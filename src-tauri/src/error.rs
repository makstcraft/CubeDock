//! One error type for every IPC command. Serialised as `{ kind, message }` so the
//! UI can show plain-English text and branch on `kind`.
use serde::Serialize;

#[derive(Debug, Clone, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    Invalid(String),
    #[error("{0}")]
    NotFound(String),
    #[error("Couldn't reach {service}: {detail}")]
    Network { service: String, detail: String },
    #[error("The downloaded file didn't match its checksum (expected {expected}, got {actual}).")]
    Checksum { expected: String, actual: String },
    #[error("Cancelled.")]
    Cancelled,
    #[error("{0}")]
    Busy(String),
    #[error("File error: {0}")]
    Io(String),
    #[error("{0}")]
    Other(String),
    /// The UI opens the EULA dialog on this kind instead of showing a toast.
    #[error("{0}")]
    EulaNeeded(String),
    /// The UI offers to download the missing Java on this kind.
    #[error("{0}")]
    JavaMissing(String),
}

impl AppError {
    fn kind(&self) -> &'static str {
        match self {
            AppError::Invalid(_) => "invalid",
            AppError::NotFound(_) => "not_found",
            AppError::Network { .. } => "network",
            AppError::Checksum { .. } => "checksum",
            AppError::Cancelled => "cancelled",
            AppError::Busy(_) => "busy",
            AppError::Io(_) => "io",
            AppError::Other(_) => "other",
            AppError::EulaNeeded(_) => "eula_needed",
            AppError::JavaMissing(_) => "java_missing",
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Io(e.to_string())
    }
}
impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::Other(format!("Couldn't read data: {e}"))
    }
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = s.serialize_struct("AppError", 2)?;
        st.serialize_field("kind", self.kind())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

pub type Result<T> = std::result::Result<T, AppError>;
