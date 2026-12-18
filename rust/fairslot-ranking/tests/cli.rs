use serde_json::{json, Value};
use std::io::Write;
use std::process::{Command, Output, Stdio};

fn cli(input: &[u8]) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_fairslot-ranking"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(input).unwrap();
    child.wait_with_output().unwrap()
}

fn run(input: Value) -> Value {
    let output = cli(input.to_string().as_bytes());
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

fn send(prior: Vec<u32>, slots: Vec<Value>) -> Value {
    json!({"version":1,"priorBurden":prior,"slots":slots})
}

fn slot(id: &str, time: i64, feasible: bool, added: Vec<u32>) -> Value {
    json!({"id":id,"startEpochMs":time,"feasible":feasible,"addedBurden":added})
}

#[test]
fn golden_rotation_beats_earliest_and_ignores_conflicts() {
    let output = cli(include_bytes!("../fixtures/rotation.json"));
    assert!(output.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&output.stdout).unwrap(),
        serde_json::from_str::<Value>(include_str!("../fixtures/rotation.expected.json")).unwrap()
    );
}

#[test]
fn sum_then_time_then_id_break_ties_regardless_of_input_order() {
    let input = vec![
        slot("expensive", 1, true, vec![0, 3]),
        slot("T10", 2, true, vec![0, 1]),
        slot("T01", 2, true, vec![0, 1]),
        slot("later", 3, true, vec![0, 1]),
    ];
    let a = run(send(vec![4, 0], input.clone()));
    let b = run(send(vec![4, 0], input.into_iter().rev().collect()));
    assert_eq!(a, b);
    assert_eq!(a["earliestFeasibleId"], "expensive");
    let ids: Vec<_> = a["ranked"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["T01", "T10", "later", "expensive"]);
}

#[test]
fn no_feasible_slot_returns_no_recommendation() {
    let empty = json!({"version":1,"earliestFeasibleId":null,"ranked":[]});
    assert_eq!(run(send(vec![0], vec![])), empty);
    assert_eq!(
        run(send(vec![0], vec![slot("closed", 0, false, vec![0])])),
        empty
    );
}

#[test]
fn thirty_member_totals_do_not_overflow() {
    let result = run(send(
        vec![u32::MAX; 30],
        vec![slot("group", 1, true, vec![u32::MAX; 30])],
    ));
    assert_eq!(result["ranked"][0]["maxResultingBurden"], 8_589_934_590u64);
    assert_eq!(result["ranked"][0]["totalAddedBurden"], 128_849_018_850u64);
}

#[test]
fn handoff_rejects_malformed_or_ambiguous_snapshots() {
    let bad = [
        send(vec![], vec![]),
        send(vec![0; 31], vec![]),
        send(vec![0], vec![slot("wrong", 1, true, vec![0, 0])]),
        send(
            vec![0],
            vec![
                slot("same", 1, false, vec![0]),
                slot("same", 2, true, vec![0]),
            ],
        ),
        send(vec![0], vec![slot("with space", 1, true, vec![0])]),
        json!({"version":2,"priorBurden":[0],"slots":[]}),
        json!({"version":1,"priorBurden":[-1],"slots":[]}),
        json!({"version":1,"priorBurden":[0],"slots":[],"email":"m01@example.invalid"}),
        send(
            vec![0],
            (0..257)
                .map(|i| slot(&format!("t{i}"), i, true, vec![0]))
                .collect(),
        ),
    ];
    for case in bad {
        let output = cli(case.to_string().as_bytes());
        assert!(!output.status.success(), "unexpectedly valid case: {case}");
        assert!(output.stdout.is_empty());
    }
}

#[test]
fn oversized_input_is_rejected() {
    let output = cli(&vec![b' '; 131_073]);
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert!(String::from_utf8_lossy(&output.stderr).contains("128 KiB"));
}
