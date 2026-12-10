//! Strict Chilean RUT handling (modulo-11).

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RutError {
    #[error("RUT vacío")]
    Empty,
    #[error("RUT con formato inválido")]
    InvalidFormat,
    #[error("dígito verificador incorrecto")]
    InvalidCheckDigit,
}

/// A validated RUT: body digits and verifier (`0-9` or `K`).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Rut {
    body: u32,
    dv: char,
}

/// Computes the modulo-11 verifier digit for a RUT body.
pub fn compute_dv(mut body: u32) -> char {
    let mut sum: u32 = 0;
    let mut factor: u32 = 2;
    while body > 0 {
        sum += (body % 10) * factor;
        body /= 10;
        factor = if factor == 7 { 2 } else { factor + 1 };
    }
    match 11 - (sum % 11) {
        11 => '0',
        10 => 'K',
        n => char::from_digit(n, 10).unwrap_or('0'),
    }
}

impl Rut {
    /// Parses `12.345.678-9`, `12345678-9`, `123456789`, `12345678k`.
    pub fn parse(input: &str) -> Result<Self, RutError> {
        let cleaned: String = input
            .chars()
            .filter(|c| !matches!(c, '.' | '-' | ' '))
            .map(|c| c.to_ascii_uppercase())
            .collect();
        if cleaned.is_empty() {
            return Err(RutError::Empty);
        }
        if cleaned.len() < 2 || cleaned.len() > 9 {
            return Err(RutError::InvalidFormat);
        }
        let (body_str, dv_str) = cleaned.split_at(cleaned.len() - 1);
        if !body_str.chars().all(|c| c.is_ascii_digit()) {
            return Err(RutError::InvalidFormat);
        }
        let dv = dv_str.chars().next().ok_or(RutError::InvalidFormat)?;
        if !(dv.is_ascii_digit() || dv == 'K') {
            return Err(RutError::InvalidFormat);
        }
        let body: u32 = body_str.parse().map_err(|_| RutError::InvalidFormat)?;
        if body == 0 {
            return Err(RutError::InvalidFormat);
        }
        if compute_dv(body) != dv {
            return Err(RutError::InvalidCheckDigit);
        }
        Ok(Self { body, dv })
    }

    /// Canonical storage form: `12345678-9`.
    pub fn normalized(&self) -> String {
        format!("{}-{}", self.body, self.dv)
    }

    /// Display form: `12.345.678-9`.
    pub fn formatted(&self) -> String {
        let digits = self.body.to_string();
        let mut out = String::with_capacity(digits.len() + 4);
        for (i, c) in digits.chars().enumerate() {
            if i > 0 && (digits.len() - i) % 3 == 0 {
                out.push('.');
            }
            out.push(c);
        }
        format!("{out}-{}", self.dv)
    }
}

impl fmt::Display for Rut {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.formatted())
    }
}

/// Validates and returns the normalized form.
pub fn normalize_rut(input: &str) -> Result<String, RutError> {
    Rut::parse(input).map(|r| r.normalized())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_known_dvs() {
        assert_eq!(compute_dv(12_345_678), '5');
        assert_eq!(compute_dv(11_111_111), '1');
        assert_eq!(compute_dv(76_086_428), '5');
        assert_eq!(compute_dv(6), 'K');
    }

    #[test]
    fn parses_various_formats() {
        for s in [
            "12.345.678-5",
            "12345678-5",
            "123456785",
            " 12.345.678 - 5 ",
        ] {
            assert_eq!(Rut::parse(s).unwrap().normalized(), "12345678-5");
        }
    }

    #[test]
    fn handles_k_case_insensitive() {
        assert_eq!(normalize_rut("6-k").unwrap(), "6-K");
    }

    #[test]
    fn formats_display() {
        assert_eq!(Rut::parse("123456785").unwrap().formatted(), "12.345.678-5");
        assert_eq!(Rut::parse("6K").unwrap().to_string(), "6-K");
    }

    #[test]
    fn rejects_bad_check_digit() {
        assert_eq!(Rut::parse("12345678-9"), Err(RutError::InvalidCheckDigit));
    }

    #[test]
    fn rejects_malformed() {
        assert_eq!(Rut::parse(""), Err(RutError::Empty));
        assert_eq!(Rut::parse("abc-1"), Err(RutError::InvalidFormat));
        assert_eq!(Rut::parse("1"), Err(RutError::InvalidFormat));
        assert_eq!(Rut::parse("0-0"), Err(RutError::InvalidFormat));
        assert_eq!(Rut::parse("1234567890-1"), Err(RutError::InvalidFormat));
    }
}
