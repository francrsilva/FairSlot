use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

const MAX_MEMBERS: usize = 30;
const MAX_SLOTS: usize = 256;
const MAX_SLOT_ID_BYTES: usize = 64;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Request {
    pub version: u8,
    /// Position i represents the same synthetic member in every vector.
    pub prior_burden: Vec<u32>,
    pub slots: Vec<Slot>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Slot {
    pub id: String,
    pub start_epoch_ms: i64,
    /// Hard availability, duration and attendance are determined upstream.
    pub feasible: bool,
    pub added_burden: Vec<u32>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RankedSlot {
    pub id: String,
    pub start_epoch_ms: i64,
    pub max_resulting_burden: u64,
    pub total_added_burden: u64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Response {
    pub version: u8,
    pub earliest_feasible_id: Option<String>,
    pub ranked: Vec<RankedSlot>,
}

pub fn rank(input: Request) -> Result<Response, &'static str> {
    if input.version != 1 {
        return Err("unsupported request version");
    }
    let members = input.prior_burden.len();
    if !(1..=MAX_MEMBERS).contains(&members) {
        return Err("expected from 1 to 30 member positions");
    }
    if input.slots.len() > MAX_SLOTS {
        return Err("too many candidates");
    }

    let mut ids = BTreeSet::new();
    let mut ranked = Vec::new();
    for slot in &input.slots {
        // Restrict identifier encoding so the tiebreak agrees between runtimes.
        if slot.id.is_empty()
            || slot.id.len() > MAX_SLOT_ID_BYTES
            || !slot
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        {
            return Err("invalid candidate id");
        }
        if !ids.insert(slot.id.as_str()) {
            return Err("duplicate candidate id");
        }
        if slot.added_burden.len() != members {
            return Err("candidate burden vector length does not match member count");
        }
        if !slot.feasible {
            continue;
        }

        let mut max_resulting_burden = 0;
        let mut total_added_burden = 0;
        for (&before, &added) in input.prior_burden.iter().zip(&slot.added_burden) {
            max_resulting_burden = max_resulting_burden.max(u64::from(before) + u64::from(added));
            total_added_burden += u64::from(added);
        }
        ranked.push(RankedSlot {
            id: slot.id.clone(),
            start_epoch_ms: slot.start_epoch_ms,
            max_resulting_burden,
            total_added_burden,
        });
    }
    let earliest_feasible_id = ranked
        .iter()
        .min_by(|a, b| (a.start_epoch_ms, &a.id).cmp(&(b.start_epoch_ms, &b.id)))
        .map(|candidate| candidate.id.clone());

    ranked.sort_unstable_by(|a, b| {
        (
            a.max_resulting_burden,
            a.total_added_burden,
            a.start_epoch_ms,
            &a.id,
        )
            .cmp(&(
                b.max_resulting_burden,
                b.total_added_burden,
                b.start_epoch_ms,
                &b.id,
            ))
    });
    Ok(Response {
        version: 1,
        earliest_feasible_id,
        ranked,
    })
}
