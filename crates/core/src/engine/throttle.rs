use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_SLEEP_SLICE: Duration = Duration::from_millis(50);
const MIN_BURST_BYTES: f64 = 4096.0;
const SPEED_WINDOW: Duration = Duration::from_secs(3);
const MIN_ELAPSED_SECS: f64 = 0.05;

#[derive(Debug)]
struct LimiterState {
    limit_bytes_per_sec: Option<u64>,
    tokens: f64,
    last_refill: Instant,
}

impl LimiterState {
    fn burst_capacity(rate: u64) -> f64 {
        #[expect(clippy::cast_precision_loss)]
        let rate_f = rate as f64;
        (rate_f * 0.25)
            .clamp(1.0, rate_f)
            .max(MIN_BURST_BYTES.min(rate_f))
    }

    fn refill(&mut self, now: Instant, rate: u64) {
        let elapsed = now
            .saturating_duration_since(self.last_refill)
            .as_secs_f64();
        self.last_refill = now;
        if elapsed > 0.0 {
            #[expect(clippy::cast_precision_loss)]
            let added = elapsed * (rate as f64);
            let cap = Self::burst_capacity(rate);
            self.tokens = (self.tokens + added).min(cap);
        }
    }
}

/// Thread-safe async token-bucket bandwidth limiter.
///
/// A limit of `None` or `Some(0)` means unlimited throughput.
#[derive(Debug, Clone)]
pub struct BandwidthLimiter {
    inner: Arc<Mutex<LimiterState>>,
}

impl BandwidthLimiter {
    #[must_use]
    pub fn new(limit_bytes_per_sec: Option<u64>) -> Self {
        let normalized = limit_bytes_per_sec.filter(|&v| v > 0);
        let initial_tokens = normalized.map_or(0.0, LimiterState::burst_capacity);
        Self {
            inner: Arc::new(Mutex::new(LimiterState {
                limit_bytes_per_sec: normalized,
                tokens: initial_tokens,
                last_refill: Instant::now(),
            })),
        }
    }

    /// Updates the speed cap dynamically; `None` or `Some(0)` removes the cap.
    pub fn set_limit(&self, limit_bytes_per_sec: Option<u64>) {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let normalized = limit_bytes_per_sec.filter(|&v| v > 0);
        guard.limit_bytes_per_sec = normalized;
        guard.last_refill = Instant::now();
        if let Some(rate) = normalized {
            let cap = LimiterState::burst_capacity(rate);
            if guard.tokens > cap {
                guard.tokens = cap;
            }
        }
    }

    #[must_use]
    pub fn limit(&self) -> Option<u64> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .limit_bytes_per_sec
    }

    /// Waits until `bytes` of transfer budget are available under the configured cap.
    pub async fn acquire(&self, bytes: u64) {
        if bytes == 0 {
            return;
        }
        let mut remaining = bytes;
        loop {
            let sleep_for = {
                let mut guard = self
                    .inner
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                let Some(rate) = guard.limit_bytes_per_sec else {
                    return;
                };
                let now = Instant::now();
                guard.refill(now, rate);

                #[expect(clippy::cast_precision_loss)]
                let needed = remaining as f64;
                if guard.tokens >= needed {
                    guard.tokens -= needed;
                    return;
                }

                if guard.tokens >= 1.0 {
                    #[expect(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                    let consume = guard.tokens.floor() as u64;
                    let taken = consume.min(remaining);
                    remaining = remaining.saturating_sub(taken);
                    #[expect(clippy::cast_precision_loss)]
                    let taken_f = taken as f64;
                    guard.tokens = (guard.tokens - taken_f).max(0.0);
                    if remaining == 0 {
                        return;
                    }
                }

                #[expect(clippy::cast_precision_loss)]
                let deficit_secs = (remaining as f64) / (rate as f64);
                Duration::from_secs_f64(deficit_secs.max(0.001)).min(MAX_SLEEP_SLICE)
            };

            tokio::time::sleep(sleep_for).await;
        }
    }
}

#[derive(Debug, Default)]
struct SpeedMeterState {
    samples: VecDeque<(Instant, u64)>,
    window_bytes: u64,
    total_bytes: u64,
    started_at: Option<Instant>,
}

impl SpeedMeterState {
    fn evict_expired(&mut self, now: Instant) {
        while let Some(&(ts, bytes)) = self.samples.front() {
            if now.saturating_duration_since(ts) > SPEED_WINDOW {
                self.samples.pop_front();
                self.window_bytes = self.window_bytes.saturating_sub(bytes);
            } else {
                break;
            }
        }
    }
}

/// Rolling 3-second throughput meter for active downloads.
#[derive(Debug, Clone, Default)]
pub struct SpeedMeter {
    inner: Arc<Mutex<SpeedMeterState>>,
}

impl SpeedMeter {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn record(&self, bytes: u64) {
        if bytes == 0 {
            return;
        }
        let now = Instant::now();
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.started_at.get_or_insert(now);
        guard.samples.push_back((now, bytes));
        guard.window_bytes = guard.window_bytes.saturating_add(bytes);
        guard.total_bytes = guard.total_bytes.saturating_add(bytes);
        guard.evict_expired(now);
    }

    #[must_use]
    pub fn bytes_per_sec(&self) -> u64 {
        let now = Instant::now();
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.evict_expired(now);
        if guard.window_bytes == 0 {
            return 0;
        }
        let span = guard
            .started_at
            .map_or(SPEED_WINDOW, |start| now.saturating_duration_since(start))
            .min(SPEED_WINDOW)
            .as_secs_f64()
            .max(MIN_ELAPSED_SECS);
        #[expect(clippy::cast_precision_loss)]
        let rate = (guard.window_bytes as f64) / span;
        #[expect(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        {
            rate.round() as u64
        }
    }

    #[must_use]
    pub fn total_bytes(&self) -> u64 {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .total_bytes
    }

    pub fn reset(&self) {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.samples.clear();
        guard.window_bytes = 0;
        guard.total_bytes = 0;
        guard.started_at = None;
    }
}
