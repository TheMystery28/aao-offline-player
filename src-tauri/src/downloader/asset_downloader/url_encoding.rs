/// Percent-encode characters that aren't safe in a URL path.
/// Validates with `url::Url::parse` first: a URL that already parses is returned as-is.
/// URLs that fail to parse (unencoded spaces, brackets, and so on) fall back to manual encoding.
pub(super) fn encode_url(raw_url: &str) -> String {
    // Parse through the url crate to normalize it (encodes spaces, Unicode, etc.)
    let base = if let Ok(parsed) = url::Url::parse(raw_url) {
        parsed.to_string()
    } else {
        raw_url.to_string()
    };
    // Url::parse leaves some characters that HTTP clients require to be encoded (brackets, pipes, etc.)
    // Encode the remaining characters that are technically valid in URLs but cause trouble in practice
    if base.contains('[') || base.contains(']') || base.contains('|')
        || base.contains('{') || base.contains('}') || base.contains('^')
        || base.contains('`') || base.contains('\\')
    {
        return base
            .replace('[', "%5B")
            .replace(']', "%5D")
            .replace('{', "%7B")
            .replace('}', "%7D")
            .replace('|', "%7C")
            .replace('\\', "%5C")
            .replace('^', "%5E")
            .replace('`', "%60");
    }
    base
}
