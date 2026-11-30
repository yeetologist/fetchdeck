//! Scheduler: start, pause and speed-limit actions at a daily time (ADR-032), edited as one
//! `HH:MM [days] action` line per entry.

use std::time::Duration;

use chrono::{Datelike, Local, NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};

use crate::client::{CoreClient, CoreError};

const TICK: Duration = Duration::from_secs(20);
const ALL_DAYS: u8 = 0b0111_1111;
const WEEKDAYS: u8 = 0b0001_1111;
const WEEKENDS: u8 = 0b0110_0000;
const DAY_NAMES: [&str; 7] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/// What a schedule entry does to the download queue.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ScheduleAction {
    Start,
    Pause,
    /// `Some(bytes per second)`, or `None` for no limit.
    Speed(Option<u64>),
}

/// One scheduled action; `days` is a bitmask with Monday at `1 << 0` and Sunday at `1 << 6`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScheduleEntry {
    pub hour: u8,
    pub minute: u8,
    pub days: u8,
    pub action: ScheduleAction,
}

/// Parses `HH:MM [days] action` lines; blank lines and `#` comments are skipped.
pub fn parse_schedule(text: &str) -> Result<Vec<ScheduleEntry>, String> {
    let mut entries = Vec::new();
    for (index, raw) in text.lines().enumerate() {
        let line = raw.trim();
        let number = index + 1;
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut tokens = line.split_whitespace();
        let time = tokens.next().unwrap_or_default();
        let Some((hour, minute)) = parse_time(time) else {
            return Err(format!("line {number}: invalid time '{time}'"));
        };
        let rest: Vec<&str> = tokens.collect();
        let (days, action) = match rest.as_slice() {
            [action] => (ALL_DAYS, *action),
            [days, action] => (
                parse_days(days).map_err(|err| format!("line {number}: {err}"))?,
                *action,
            ),
            _ => {
                return Err(format!(
                    "line {number}: expected HH:MM [days] action, got '{line}'"
                ));
            }
        };
        let action = parse_action(action).map_err(|err| format!("line {number}: {err}"))?;
        entries.push(ScheduleEntry {
            hour,
            minute,
            days,
            action,
        });
    }
    Ok(entries)
}

/// Inverse of [`parse_schedule`], for showing the saved schedule in the Settings form.
#[must_use]
pub fn format_schedule(entries: &[ScheduleEntry]) -> String {
    let lines: Vec<String> = entries
        .iter()
        .map(|entry| {
            format!(
                "{:02}:{:02} {} {}",
                entry.hour,
                entry.minute,
                format_days(entry.days),
                format_action(entry.action)
            )
        })
        .collect();
    lines.join("\n")
}

fn parse_time(text: &str) -> Option<(u8, u8)> {
    let (hour, minute) = text.split_once(':')?;
    if hour.len() != 2 || minute.len() != 2 {
        return None;
    }
    let hour: u8 = hour.parse().ok()?;
    let minute: u8 = minute.parse().ok()?;
    (hour < 24 && minute < 60).then_some((hour, minute))
}

fn parse_days(text: &str) -> Result<u8, String> {
    let lower = text.to_ascii_lowercase();
    match lower.as_str() {
        "daily" => return Ok(ALL_DAYS),
        "weekdays" => return Ok(WEEKDAYS),
        "weekends" => return Ok(WEEKENDS),
        _ => {}
    }
    let mut mask = 0_u8;
    for part in lower.split(',') {
        match DAY_NAMES.iter().position(|name| *name == part) {
            Some(index) => mask |= 1 << index,
            None => return Err(format!("unknown day '{part}'")),
        }
    }
    Ok(mask)
}

fn format_days(days: u8) -> String {
    match days {
        ALL_DAYS => return "daily".to_owned(),
        WEEKDAYS => return "weekdays".to_owned(),
        WEEKENDS => return "weekends".to_owned(),
        _ => {}
    }
    let names: Vec<&str> = DAY_NAMES
        .iter()
        .enumerate()
        .filter(|(index, _)| days & (1 << index) != 0)
        .map(|(_, name)| *name)
        .collect();
    if names.is_empty() {
        "daily".to_owned()
    } else {
        names.join(",")
    }
}

fn parse_action(text: &str) -> Result<ScheduleAction, String> {
    match text.to_ascii_lowercase().as_str() {
        "start" => Ok(ScheduleAction::Start),
        "pause" => Ok(ScheduleAction::Pause),
        "speed=off" => Ok(ScheduleAction::Speed(None)),
        lower => {
            let Some(value) = lower.strip_prefix("speed=") else {
                return Err(format!("unknown action '{text}'"));
            };
            parse_speed(value)
                .map(|bytes| ScheduleAction::Speed(Some(bytes)))
                .ok_or_else(|| format!("invalid speed '{text}'"))
        }
    }
}

fn parse_speed(value: &str) -> Option<u64> {
    let (digits, factor) = match value.strip_suffix('k') {
        Some(digits) => (digits, 1024),
        None => match value.strip_suffix('m') {
            Some(digits) => (digits, 1024 * 1024),
            None => (value, 1),
        },
    };
    match digits.parse::<u64>() {
        Ok(number) if number >= 1 => number.checked_mul(factor),
        _ => None,
    }
}

fn format_action(action: ScheduleAction) -> String {
    match action {
        ScheduleAction::Start => "start".to_owned(),
        ScheduleAction::Pause => "pause".to_owned(),
        ScheduleAction::Speed(None) => "speed=off".to_owned(),
        ScheduleAction::Speed(Some(bytes)) => {
            if bytes % (1024 * 1024) == 0 {
                format!("speed={}m", bytes / (1024 * 1024))
            } else if bytes % 1024 == 0 {
                format!("speed={}k", bytes / 1024)
            } else {
                format!("speed={bytes}")
            }
        }
    }
}

/// Actions whose scheduled minute falls in `(from, to]`, in time order.
pub(crate) fn due(
    entries: &[ScheduleEntry],
    from: NaiveDateTime,
    to: NaiveDateTime,
) -> Vec<ScheduleAction> {
    let mut fired: Vec<(NaiveDateTime, ScheduleAction)> = Vec::new();
    let mut date: NaiveDate = from.date();
    while date <= to.date() {
        let bit = 1_u8 << date.weekday().num_days_from_monday();
        for entry in entries {
            if entry.days & bit == 0 {
                continue;
            }
            let Some(at) = date.and_hms_opt(u32::from(entry.hour), u32::from(entry.minute), 0)
            else {
                continue;
            };
            if at > from && at <= to {
                fired.push((at, entry.action));
            }
        }
        let Some(next) = date.succ_opt() else {
            break;
        };
        date = next;
    }
    fired.sort_by_key(|(at, _)| *at);
    fired.into_iter().map(|(_, action)| action).collect()
}

/// Applies the schedule while the core runs; config changes take effect on the next tick.
pub(crate) fn spawn(client: CoreClient) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut last = Local::now().naive_local();
        let mut tick = tokio::time::interval(TICK);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        tick.tick().await;
        loop {
            tick.tick().await;
            let now = Local::now().naive_local();
            if now < last {
                last = now;
                continue;
            }
            let entries = client.config().await.schedule;
            let fired = due(&entries, last, now);
            last = now;
            for action in fired {
                if let Err(err) = apply(&client, action).await {
                    tracing::warn!(%err, ?action, "schedule action failed");
                }
            }
        }
    })
}

async fn apply(client: &CoreClient, action: ScheduleAction) -> Result<(), CoreError> {
    match action {
        ScheduleAction::Start => client.start_all().await,
        ScheduleAction::Pause => {
            client.pause_all().await;
            Ok(())
        }
        ScheduleAction::Speed(limit) => client.set_speed_limit(limit).await,
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;

    fn entry(hour: u8, minute: u8, days: u8, action: ScheduleAction) -> ScheduleEntry {
        ScheduleEntry {
            hour,
            minute,
            days,
            action,
        }
    }

    fn at(date: (i32, u32, u32), hour: u32, minute: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(date.0, date.1, date.2)
            .and_then(|d| d.and_hms_opt(hour, minute, 0))
            .expect("valid moment")
    }

    #[test]
    fn parses_every_day_form_action_and_skips_comments() {
        let text = "# morning\n\n09:30 start\n07:00 daily pause\n18:15 weekdays speed=500k\n\
                    20:00 weekends speed=off\n22:00 mon,wed,fri speed=1048576\n06:05 Tue speed=1000000";
        assert_eq!(
            parse_schedule(text).expect("valid"),
            [
                entry(9, 30, ALL_DAYS, ScheduleAction::Start),
                entry(7, 0, ALL_DAYS, ScheduleAction::Pause),
                entry(18, 15, WEEKDAYS, ScheduleAction::Speed(Some(500 * 1024))),
                entry(20, 0, WEEKENDS, ScheduleAction::Speed(None)),
                entry(22, 0, 0b0001_0101, ScheduleAction::Speed(Some(1024 * 1024))),
                entry(6, 5, 0b0000_0010, ScheduleAction::Speed(Some(1_000_000))),
            ]
        );
        assert_eq!(parse_schedule(" \n# nothing\n").expect("empty"), []);
    }

    #[test]
    fn reports_errors_with_their_line_number() {
        for (text, expected) in [
            ("09:00 start\n25:00 start", "line 2: invalid time '25:00'"),
            ("9:00 start", "line 1: invalid time '9:00'"),
            ("09:00 start\n09:30 go", "line 2: unknown action 'go'"),
            ("09:00 xyz start", "line 1: unknown day 'xyz'"),
            ("09:00 mon,funday start", "line 1: unknown day 'funday'"),
            ("09:00 speed=0", "line 1: invalid speed 'speed=0'"),
            ("09:00 speed=fast", "line 1: invalid speed 'speed=fast'"),
            ("09:00", "line 1: expected HH:MM [days] action, got '09:00'"),
            (
                "09:00 daily start extra",
                "line 1: expected HH:MM [days] action, got '09:00 daily start extra'",
            ),
        ] {
            assert_eq!(parse_schedule(text), Err(expected.to_owned()), "{text}");
        }
    }

    #[test]
    fn format_round_trips_through_parse() {
        let entries = [
            entry(9, 30, ALL_DAYS, ScheduleAction::Start),
            entry(7, 0, WEEKDAYS, ScheduleAction::Pause),
            entry(20, 0, WEEKENDS, ScheduleAction::Speed(None)),
            entry(22, 15, 0b0001_0101, ScheduleAction::Speed(Some(1536))),
            entry(
                23,
                0,
                0b0100_0000,
                ScheduleAction::Speed(Some(2 * 1024 * 1024)),
            ),
            entry(0, 0, 0b0000_0001, ScheduleAction::Speed(Some(1000))),
        ];
        let text = format_schedule(&entries);
        assert_eq!(
            text,
            "09:30 daily start\n07:00 weekdays pause\n20:00 weekends speed=off\n\
             22:15 mon,wed,fri speed=1536\n23:00 sun speed=2m\n00:00 mon speed=1000"
        );
        assert_eq!(parse_schedule(&text), Ok(entries.to_vec()));
        assert_eq!(format_schedule(&[]), "");
    }

    #[test]
    fn due_fires_once_inside_the_window_only() {
        let entries = [entry(9, 0, ALL_DAYS, ScheduleAction::Start)];
        let day = (2026, 12, 1);
        assert_eq!(
            due(&entries, at(day, 8, 59), at(day, 9, 0)),
            [ScheduleAction::Start]
        );
        assert_eq!(due(&entries, at(day, 9, 0), at(day, 9, 1)), []);
        assert_eq!(
            due(&entries, at(day, 8, 0), at(day, 10, 0)),
            [ScheduleAction::Start]
        );
        assert_eq!(due(&entries, at(day, 9, 1), at(day, 9, 1)), vec![]);
    }

    #[test]
    fn due_crosses_midnight_and_keeps_time_order() {
        let entries = [
            entry(23, 30, ALL_DAYS, ScheduleAction::Pause),
            entry(0, 15, ALL_DAYS, ScheduleAction::Speed(Some(1024))),
        ];
        assert_eq!(
            due(
                &entries,
                at((2026, 11, 30), 23, 0),
                at((2026, 12, 1), 0, 30)
            ),
            [ScheduleAction::Pause, ScheduleAction::Speed(Some(1024)),]
        );
    }

    #[test]
    fn due_honours_weekdays() {
        // 2026-12-04 is a Friday, so a weekday-only entry fires then but not on Saturday.
        let entries = [entry(9, 0, WEEKDAYS, ScheduleAction::Start)];
        assert_eq!(
            due(&entries, at((2026, 12, 4), 8, 0), at((2026, 12, 4), 10, 0)),
            [ScheduleAction::Start]
        );
        assert_eq!(
            due(&entries, at((2026, 12, 5), 8, 0), at((2026, 12, 5), 10, 0)),
            vec![]
        );
        // A weekend window that starts on Friday still fires Friday's entry.
        assert_eq!(
            due(&entries, at((2026, 12, 4), 8, 0), at((2026, 12, 6), 10, 0)),
            [ScheduleAction::Start]
        );
    }

    #[test]
    fn due_returns_entries_in_time_order_and_once_per_day() {
        let entries = [
            entry(18, 0, ALL_DAYS, ScheduleAction::Pause),
            entry(6, 0, ALL_DAYS, ScheduleAction::Start),
        ];
        assert_eq!(
            due(&entries, at((2026, 12, 1), 0, 0), at((2026, 12, 2), 23, 59)),
            [
                ScheduleAction::Start,
                ScheduleAction::Pause,
                ScheduleAction::Start,
                ScheduleAction::Pause,
            ]
        );
    }
}
