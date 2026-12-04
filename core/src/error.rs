use std::fmt;

/// Every failure the core can report. `Validation` messages are written for the person using the app.
#[derive(Debug)]
pub enum Error {
    Validation(String),
    Db(rusqlite::Error),
    Io(std::io::Error),
    Other(String),
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn validation(msg: impl Into<String>) -> Self { Error::Validation(msg.into()) }
    pub fn other(msg: impl Into<String>) -> Self { Error::Other(msg.into()) }

    /// A UNIQUE / CHECK / FOREIGN KEY violation.
    pub fn is_constraint(&self) -> bool {
        matches!(self, Error::Db(rusqlite::Error::SqliteFailure(e, _))
            if e.code == rusqlite::ErrorCode::ConstraintViolation)
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Validation(m) | Error::Other(m) => write!(f, "{m}"),
            Error::Db(rusqlite::Error::SqliteFailure(_, Some(m))) => write!(f, "{m}"),
            Error::Db(e) => write!(f, "{e}"),
            Error::Io(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self { Error::Db(e) }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self { Error::Io(e) }
}

/// `check(cond, "message")` — a validation failure when `cond` is false.
pub fn check(cond: bool, msg: impl Into<String>) -> Result<()> {
    if cond { Ok(()) } else { Err(Error::Validation(msg.into())) }
}
