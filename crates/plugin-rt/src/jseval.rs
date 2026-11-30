//! Runs a page-supplied `f()` in a bare `QuickJS` context (ADR-032).
//!
//! No host objects are installed: the function only computes a key string.

use std::time::{Duration, Instant};

use rquickjs::{CatchResultExt, Context, Ctx, Function, Runtime, Value};

use crate::PluginError;

const MEMORY_LIMIT: usize = 16 * 1024 * 1024;
const EVAL_TIMEOUT: Duration = Duration::from_secs(1);

fn classify<E: std::fmt::Display>(err: E) -> PluginError {
    let message = err.to_string();
    if message.contains("interrupted") {
        PluginError::Timeout
    } else if message.contains("out of memory") {
        PluginError::OutOfMemory
    } else {
        PluginError::Execution(message)
    }
}

fn caught<T>(ctx: &Ctx<'_>, result: rquickjs::Result<T>) -> Result<T, PluginError> {
    result.catch(ctx).map_err(classify)
}

/// Evaluates `source` and returns the string result of its global `f()`.
pub fn eval_key_function(source: &str) -> Result<String, PluginError> {
    let runtime = Runtime::new().map_err(classify)?;
    runtime.set_memory_limit(MEMORY_LIMIT);
    let deadline = Instant::now() + EVAL_TIMEOUT;
    runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= deadline)));
    let context = Context::full(&runtime).map_err(classify)?;
    context.with(|ctx| {
        caught(&ctx, ctx.eval::<(), _>(source))?;
        let function: Function = caught(&ctx, ctx.globals().get("f"))?;
        let value: Value = caught(&ctx, function.call(()))?;
        value.as_string().map_or_else(
            || {
                Err(PluginError::InvalidResult(
                    "f() must return a string".to_owned(),
                ))
            },
            |text| caught(&ctx, text.to_string()),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::eval_key_function;
    use crate::PluginError;
    use std::time::{Duration, Instant};

    #[test]
    fn returns_the_hex_key_string() {
        let key = eval_key_function("function f(){ return '30313233'; }").expect("eval");
        assert_eq!(key, "30313233");
    }

    #[test]
    fn js_throw_is_an_error() {
        let err = eval_key_function("function f(){ throw new Error('nope'); }").expect_err("throw");
        assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
    }

    #[test]
    fn non_string_result_is_an_error() {
        let err = eval_key_function("function f(){ return 42; }").expect_err("number");
        assert!(matches!(err, PluginError::InvalidResult(_)), "{err:?}");
    }

    #[test]
    fn infinite_loop_hits_the_time_limit() {
        let started = Instant::now();
        let err = eval_key_function("function f(){ while(true){} }").expect_err("timeout");
        assert!(matches!(err, PluginError::Timeout), "{err:?}");
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
