//! Edits one version of a client file and keeps the rest of it, comments included.

use toml_edit::{value, DocumentMut, Item, Key, Table};

use super::client_doc::{check_version_settings, syntax_error};
use crate::error::SudoratioError;

fn parse(toml: &str) -> Result<DocumentMut, SudoratioError> {
    toml.parse()
        .map_err(|e: toml_edit::TomlError| syntax_error(e.message(), e.span(), toml))
}

fn into_table(item: Item) -> Result<Table, SudoratioError> {
    let mut table = item.into_table().map_err(|_| {
        SudoratioError::ClientProfileParse("Write versions as tables: [version.\"1.0\"]".into())
    })?;
    table.set_dotted(false);
    Ok(table)
}

/// The `version` table, with every version in it as a table of its own.
fn versions(doc: &mut DocumentMut) -> Result<&mut Table, SudoratioError> {
    let mut all = into_table(doc.remove("version").unwrap_or(Item::Table(Table::new())))?;
    all.set_implicit(true);
    for (_, item) in all.iter_mut() {
        *item = Item::Table(into_table(std::mem::take(item))?);
    }
    let slot = doc.entry("version").or_insert(Item::Table(all));
    Ok(slot.as_table_mut().expect("just inserted"))
}

/// Print the table, and those inside it, at `position`.
fn set_position(table: &mut Table, position: Option<isize>) {
    table.set_position(position);
    for (_, item) in table.iter_mut() {
        if let Some(t) = item.as_table_mut() {
            set_position(t, position);
        }
    }
}

fn last_position(table: &Table) -> Option<isize> {
    let nested = table.iter().filter_map(|(_, i)| i.as_table());
    nested
        .map(last_position)
        .max()
        .flatten()
        .max(table.position())
}

/// The settings of one version. `None` if the file doesn't have it.
pub(crate) fn read_version(source: &str, version: &str) -> Result<Option<String>, SudoratioError> {
    let mut doc = parse(source)?;
    let Some(item) = versions(&mut doc)?.remove(version) else {
        return Ok(None);
    };
    let mut table = into_table(item)?;
    // A comment above the header belongs to the file, not to the settings.
    table.decor_mut().clear();
    let settings = DocumentMut::from(table).to_string();
    Ok(Some(settings.trim().to_string()))
}

/// Settings for a new version that inherits from `version`. The User-Agent and the peer ID prefix
/// are copied, because they are never inherited.
pub(crate) fn inherit_version(
    source: &str,
    version: &str,
) -> Result<Option<String>, SudoratioError> {
    let Some(settings) = read_version(source, version)? else {
        return Ok(None);
    };
    let old = parse(&settings)?;
    let mut new = DocumentMut::new();
    new["inherits"] = value(version);
    if let Some(user_agent) = old.get("user_agent") {
        new["user_agent"] = user_agent.clone();
    }
    if let Some(prefix) = old.get("peer_id").and_then(|p| p.get("prefix")) {
        let mut prefix = prefix.clone();
        if let Some(v) = prefix.as_value_mut() {
            v.decor_mut().clear();
        }
        let mut peer_id = Table::new();
        peer_id.set_dotted(true);
        peer_id.insert("prefix", prefix);
        new["peer_id"] = Item::Table(peer_id);
    }
    Ok(Some(new.to_string().trim().to_string()))
}

/// Replace the version `old`, or add one at the end. Versions that inherit from `old` follow it.
pub(crate) fn write_version(
    source: &str,
    old: Option<&str>,
    version: &str,
    settings: &str,
) -> Result<String, SudoratioError> {
    let mut table = parse(settings)?.as_table().clone();
    check_version_settings(settings)?;
    table.set_implicit(false);

    let mut doc = parse(source)?;
    let end = last_position(doc.as_table());
    let tables = versions(&mut doc)?;
    let replaced = match old.and_then(|v| tables.remove(v)) {
        Some(item) => Some(into_table(item)?),
        None => None,
    };
    match &replaced {
        Some(old) => {
            set_position(&mut table, old.position());
            *table.decor_mut() = old.decor().clone();
        }
        None => {
            set_position(&mut table, end.map(|p| p + 1));
            table.decor_mut().set_prefix("\n");
        }
    }
    // Always quoted: [version.1] works, but [version.1.0] would not.
    let quoted = value(version).to_string();
    let key: Key = quoted.trim().parse().expect("a TOML string is a key");
    tables.insert_formatted(&key, Item::Table(table));
    if let Some(old) = old.filter(|v| *v != version) {
        for (_, item) in tables.iter_mut() {
            if item.get("inherits").and_then(Item::as_str) == Some(old) {
                item["inherits"] = value(version);
            }
        }
    }
    Ok(doc.to_string())
}

/// The file without `version`, or `None` if that was the only one.
pub(crate) fn remove_version(
    source: &str,
    version: &str,
) -> Result<Option<String>, SudoratioError> {
    let mut doc = parse(source)?;
    let tables = versions(&mut doc)?;
    tables.remove(version);
    let empty = tables.is_empty();
    Ok((!empty).then(|| doc.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = r#"client = "a"
# base note

# first note
[version."1"]
user_agent = "a/1"
numwant = 5 # why

[version."1".peer_id]
prefix = "-A\u008d1-"

[version."2"]
inherits = "1"
"#;

    #[test]
    fn reads_only_the_settings_of_one_version() {
        let one = read_version(FILE, "1").unwrap().unwrap();
        assert!(
            one.starts_with("user_agent = \"a/1\"\nnumwant = 5 # why"),
            "{one}"
        );
        assert!(one.contains("[peer_id]"), "{one}");
        let two = read_version(FILE, "2").unwrap();
        assert_eq!(two.as_deref(), Some("inherits = \"1\""));
        assert_eq!(read_version(FILE, "3").unwrap(), None);
    }

    #[test]
    fn a_new_version_starts_with_the_identity_of_its_parent() {
        assert_eq!(
            inherit_version(FILE, "1").unwrap().unwrap(),
            "inherits = \"1\"\nuser_agent = \"a/1\"\npeer_id.prefix = \"-A\\u008d1-\""
        );
    }

    #[test]
    fn writing_back_what_was_read_changes_nothing() {
        for v in ["1", "2"] {
            let settings = read_version(FILE, v).unwrap().unwrap();
            assert_eq!(write_version(FILE, Some(v), v, &settings).unwrap(), FILE);
        }
    }

    #[test]
    fn edits_keep_order_comments_and_inheritance() {
        let nested = "[peer_id]\nprefix = \"x\"";
        let out = write_version(FILE, Some("1"), "1.1", nested).unwrap();
        let out = write_version(&out, None, "0.3", nested).unwrap();
        assert!(out.contains("# base note") && out.contains("# first note"));
        assert!(out.contains("inherits = \"1.1\""), "{out}");
        let at = |s: &str| out.find(s).unwrap_or_else(|| panic!("{s} missing: {out}"));
        assert!(at("[version.\"1.1\"") < at("[version.\"2\"]"), "{out}");
        assert!(at("[version.\"2\"]") < at("[version.\"0.3\""), "{out}");
        for v in ["1.1", "0.3"] {
            assert_eq!(read_version(&out, v).unwrap().as_deref(), Some(nested));
        }
    }

    #[test]
    fn other_ways_to_write_versions_can_be_edited_and_removed() {
        for other in [
            "client = \"a\"\nversion = { \"1\" = { numwant = 1 } }\n",
            "client = \"a\"\nversion.\"1\".numwant = 1\n",
            "client = \"a\"\n[version]\n\"1\" = { numwant = 1 }\n",
        ] {
            let two = write_version(other, None, "2", "numwant = 2").unwrap();
            let one = read_version(&two, "1").unwrap();
            assert_eq!(one.as_deref(), Some("numwant = 1"), "{two}");
            let left = remove_version(&two, "1").unwrap().unwrap();
            assert_eq!(read_version(&left, "1").unwrap(), None);
            assert_eq!(remove_version(&left, "2").unwrap(), None);
        }
    }

    #[test]
    fn settings_errors_name_the_line_in_the_settings() {
        let err = |s: &str| write_version(FILE, None, "3", s).unwrap_err().to_string();
        assert!(err("numwant = 1\nx = = 1").starts_with("Line 2: "));
        assert!(err("numwant = 1\nclient = \"b\"").starts_with("Line 2: unknown setting `client`"));
        assert!(err("numwant = \"1\"").contains("whole number"));
    }
}
