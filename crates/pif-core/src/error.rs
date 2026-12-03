//! Error type shared by the whole core. Messages follow spec section 18.1.

use thiserror::Error;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum PifError {
    #[error("Invalid GIF file.")]
    InvalidGif(String),
    #[error("The GIF contains no decodable frames.")]
    NoFrames,
    #[error("The GIF dimensions are too large.")]
    DimensionsTooLarge { width: u32, height: u32 },
    #[error("The GIF contains more than {max} frames.")]
    TooManyFrames { max: u32 },
    #[error("The file is larger than the {max_mb} MB input limit.")]
    FileTooLarge { max_mb: u32 },
    #[error("Estimated memory usage is above the safe limit.")]
    MemoryLimit { estimated_bytes: u64, limit_bytes: u64 },
    #[error("PDF generation failed.")]
    PdfGeneration(String),
    #[error("The generated PDF failed validation.")]
    PdfValidation(String),
    #[error("PIF metadata is invalid. The PDF can still be viewed as ordinary pages.")]
    MetadataInvalid(String),
    #[error("The conversion was cancelled.")]
    Cancelled,
    #[error("The conversion options are invalid.")]
    InvalidOptions(String),
}

pub type Result<T> = std::result::Result<T, PifError>;

impl PifError {
    /// Stable machine readable code (used by the web UI to pick copy and next steps).
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidGif(_) => "invalid_gif",
            Self::NoFrames => "no_frames",
            Self::DimensionsTooLarge { .. } => "dimensions_too_large",
            Self::TooManyFrames { .. } => "too_many_frames",
            Self::FileTooLarge { .. } => "file_too_large",
            Self::MemoryLimit { .. } => "memory_limit",
            Self::PdfGeneration(_) => "pdf_generation_failed",
            Self::PdfValidation(_) => "pdf_validation_failed",
            Self::MetadataInvalid(_) => "metadata_invalid",
            Self::Cancelled => "cancelled",
            Self::InvalidOptions(_) => "invalid_options",
        }
    }

    /// Technical detail for the "details" disclosure. Never a stack trace.
    pub fn detail(&self) -> String {
        match self {
            Self::InvalidGif(d)
            | Self::PdfGeneration(d)
            | Self::PdfValidation(d)
            | Self::MetadataInvalid(d)
            | Self::InvalidOptions(d) => d.clone(),
            Self::DimensionsTooLarge { width, height } => format!("{width} x {height} px"),
            Self::MemoryLimit {
                estimated_bytes,
                limit_bytes,
            } => format!("estimated {estimated_bytes} bytes, limit {limit_bytes} bytes"),
            _ => String::new(),
        }
    }
}
