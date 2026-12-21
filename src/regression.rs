use crate::{
    api::{self, AppState},
    config::Config,
    content::{Library, Skill},
    db::Db,
};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use rusqlite::params;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tower::ServiceExt;

pub(crate) fn setup() -> (AppState, Router, String, String) {
    let db = Db::open_in_memory().unwrap();
    let (library, report) =
        Library::load(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("content"));
    assert!(report.errors.is_empty(), "{:?}", report.errors);
    let mut cookies = vec![];
    for id in 1..=2 {
        let token = format!("{:064x}", id);
        let hash = Sha256::digest(token.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        let c = db.conn();
        c.execute("INSERT INTO users(id,username,display_name,password_hash) VALUES(?1,?2,'Test','unused')",params![id,format!("user{id}")]).unwrap();
        c.execute(
            "INSERT INTO profiles(user_id,exam,target,daily_minutes) VALUES(?1,'toeic',750,45)",
            [id],
        )
        .unwrap();
        c.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?1,?2,datetime('now','+1 day'))",params![hash,id]).unwrap();
        cookies.push(format!("ee_session={token}"));
    }
    let state = AppState::new(db, Arc::new(library), Config::from_env()).unwrap();
    let router = api::router(state.clone());
    (state, router, cookies.remove(0), cookies.remove(0))
}
async fn req(
    app: &Router,
    cookie: &str,
    method: &str,
    url: &str,
    data: Value,
) -> (StatusCode, Value) {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(url)
                .header("cookie", cookie)
                .header("content-type", "application/json")
                .header("x-exam-request", "1")
                .body(Body::from(data.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap();
    let value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| json!({"raw":String::from_utf8_lossy(&bytes)}));
    (status, value)
}
fn ok(response: (StatusCode, Value)) -> Value {
    assert_eq!(response.0, StatusCode::OK, "{}", response.1);
    response.1
}

#[tokio::test]
async fn full_mocks_exact_counts_privacy_draft_deadline_and_retries() {
    let (s, app, c1, c2) = setup();
    let test = ok(req(
        &app,
        &c1,
        "POST",
        "/api/tests",
        json!({"exam":"toeic","mode":"full"}),
    )
    .await);
    let id = test["attempt_id"].as_i64().unwrap();
    let items = test["items"].as_array().unwrap();
    assert_eq!(
        items
            .iter()
            .map(|it| it["questions"].as_array().unwrap().len())
            .sum::<usize>(),
        200
    );
    let mut counts = std::collections::HashMap::new();
    for it in items {
        *counts.entry(it["section"].as_str().unwrap()).or_insert(0) +=
            it["questions"].as_array().unwrap().len();
        assert!(it["audio_script"].as_array().unwrap().is_empty());
        assert!(it["questions"][0].get("answer").is_none());
    }
    for (sec, n) in [
        ("part1", 6),
        ("part2", 25),
        ("part3", 39),
        ("part4", 30),
        ("part5", 30),
        ("part6", 16),
        ("part7_single", 29),
        ("part7_multi", 25),
    ] {
        assert_eq!(counts[sec], n)
    }
    assert_eq!(
        req(&app, &c2, "GET", &format!("/api/tests/{id}"), json!({}))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let listening = items.iter().find(|it| it["skill"] == "listening").unwrap()["id"]
        .as_str()
        .unwrap();
    let audio = json!({"item_id":listening});
    ok(req(
        &app,
        &c1,
        "POST",
        &format!("/api/tests/{id}/audio"),
        audio.clone(),
    )
    .await);
    assert_eq!(
        req(&app, &c1, "POST", &format!("/api/tests/{id}/audio"), audio)
            .await
            .0,
        StatusCode::CONFLICT
    );
    let it = s.library.item(items[0]["id"].as_str().unwrap()).unwrap();
    let q = &it.questions[0];
    let answers = json!({it.id.clone():{q.id.clone():q.answer.all()[0]}});
    ok(req(
        &app,
        &c1,
        "PUT",
        &format!("/api/tests/{id}/draft"),
        json!({"answers":answers}),
    )
    .await);
    assert_eq!(
        ok(req(&app, &c1, "GET", &format!("/api/tests/{id}"), json!({})).await)["answers"],
        answers
    );
    assert_eq!(
        req(
            &app,
            &c1,
            "PUT",
            &format!("/api/tests/{id}/draft"),
            json!({"answers":{"foreign":{"bad":"x"}}})
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    s.db.conn()
        .execute(
            "UPDATE attempts SET deadline=unixepoch('now')-1 WHERE id=?1",
            [id],
        )
        .unwrap();
    assert_eq!(
        req(
            &app,
            &c1,
            "PUT",
            &format!("/api/tests/{id}/draft"),
            json!({"answers":{}})
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    let result = ok(req(
        &app,
        &c1,
        "POST",
        &format!("/api/tests/{id}/submit"),
        json!({"answers":{}}),
    )
    .await);
    assert_eq!(result["expired"], true);
    assert_eq!(result["correct"], 1);
    assert_eq!(result["scores"]["listening"]["total"], 100);
    assert_eq!(result["scores"]["reading"]["total"], 100);
    let again = ok(req(
        &app,
        &c1,
        "POST",
        &format!("/api/tests/{id}/submit"),
        json!({"answers":{}}),
    )
    .await);
    assert_eq!(result, again);
    let n: i64 =
        s.db.conn()
            .query_row(
                "SELECT COUNT(*) FROM answers WHERE attempt_id=?1",
                [id],
                |r| r.get(0),
            )
            .unwrap();
    assert_eq!(n, 200);
    ok(req(
        &app,
        &c1,
        "PUT",
        "/api/profile",
        json!({"exam":"ielts","target":6.5,"daily_minutes":45}),
    )
    .await);
    let t = ok(req(
        &app,
        &c1,
        "POST",
        "/api/tests",
        json!({"exam":"ielts","mode":"full"}),
    )
    .await);
    assert_eq!(
        t["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|it| it["questions"].as_array().unwrap().len())
            .sum::<usize>(),
        80
    );
    let r = ok(req(
        &app,
        &c1,
        "POST",
        &format!("/api/tests/{}/submit", t["attempt_id"]),
        json!({"answers":{}}),
    )
    .await);
    assert!(r["score"]["value"].is_null());
    assert!(
        ok(req(&app, &c1, "GET", "/api/dashboard", json!({})).await)["overall_estimate"].is_null()
    );
}

#[tokio::test]
async fn learning_reviews_are_private_versioned_and_reconcile_profile() {
    let (s, app, c1, c2) = setup();
    let word = s
        .library
        .words
        .iter()
        .find(|w| w.exam.matches(crate::content::Exam::Toeic))
        .unwrap()
        .word
        .clone();
    ok(req(
        &app,
        &c1,
        "POST",
        "/api/srs",
        json!({"word":word,"context":"A useful example in context."}),
    )
    .await);
    let cards = ok(req(&app, &c1, "GET", "/api/srs?exam=toeic", json!({})).await);
    assert_eq!(cards["cards"].as_array().unwrap().len(), 2);
    assert_eq!(
        ok(req(&app, &c2, "GET", "/api/srs?exam=toeic", json!({})).await)["cards"],
        json!([])
    );
    let review = json!({"word":word,"direction":"en_vi","quality":5,"version":0});
    let result = ok(req(&app, &c1, "POST", "/api/srs/review", review.clone()).await);
    assert_eq!(result["interval_days"], 1);
    assert_eq!(
        req(&app, &c1, "POST", "/api/srs/review", review.clone())
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        req(&app, &c2, "POST", "/api/srs/review", review).await.0,
        StatusCode::NOT_FOUND
    );
    let item = s
        .library
        .items
        .iter()
        .find(|i| i.skill == Skill::Reading)
        .unwrap();
    let q = &item.questions[0];
    s.db.conn()
        .execute(
            "INSERT INTO error_log(user_id,item_id,question_id,due_at) VALUES(1,?1,?2,?3)",
            params![item.id, q.id, crate::db::today()],
        )
        .unwrap();
    let review =
        json!({"item_id":item.id,"question_id":q.id,"response":q.answer.all()[0],"stage":0});
    assert_eq!(
        req(&app, &c2, "POST", "/api/errors/review", review.clone())
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let r = ok(req(&app, &c1, "POST", "/api/errors/review", review.clone()).await);
    assert_eq!(r["stage"], 1);
    assert_eq!(r["resolved"], false);
    assert_eq!(
        req(&app, &c1, "POST", "/api/errors/review", review).await.0,
        StatusCode::BAD_REQUEST
    );
    for stage in 1..=2 {
        s.db.conn()
            .execute(
                "UPDATE error_log SET due_at=?1 WHERE user_id=1",
                [crate::db::today()],
            )
            .unwrap();
        let r=ok(req(&app,&c1,"POST","/api/errors/review",json!({"item_id":item.id,"question_id":q.id,"response":q.answer.all()[0],"stage":stage})).await);
        assert_eq!(r["resolved"], stage == 2);
    }
    let plan = ok(req(&app, &c1, "GET", "/api/plan", json!({})).await);
    assert_eq!(
        plan["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["minutes"].as_i64().unwrap())
            .sum::<i64>(),
        45
    );
    ok(req(
        &app,
        &c1,
        "PUT",
        "/api/profile",
        json!({"exam":"toeic","target":750,"daily_minutes":90}),
    )
    .await);
    let plan = ok(req(&app, &c1, "GET", "/api/plan", json!({})).await);
    assert_eq!(
        plan["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["minutes"].as_i64().unwrap())
            .sum::<i64>(),
        90
    );
    ok(req(
        &app,
        &c1,
        "PUT",
        "/api/profile",
        json!({"exam":"ielts","target":6.5,"daily_minutes":60}),
    )
    .await);
    let plan = ok(req(&app, &c1, "GET", "/api/plan", json!({})).await);
    assert_eq!(plan["tasks"].as_array().unwrap().len(), 3);
    assert!(
        plan["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .all(|t| t["payload"]["exam"] == "ielts")
    );
}

#[tokio::test]
async fn submissions_parent_ownership_samples_reflections_and_four_skill_diagnostic() {
    let (s, app, c1, c2) = setup();
    let task = s
        .library
        .tasks
        .iter()
        .find(|t| t.exam == crate::content::Exam::Toeic && t.skill == Skill::Writing)
        .unwrap();
    let public = ok(req(
        &app,
        &c1,
        "GET",
        &format!("/api/tasks/{}", task.id),
        json!({}),
    )
    .await);
    assert!(public.get("samples").is_none());
    let input = json!({"task_id":task.id,"text":"The people is working with informations. In the other hand, this is a useful example because we can improve our work.","duration_sec":180,"diagnostic":true});
    let submitted = ok(req(&app, &c1, "POST", "/api/submissions", input.clone()).await);
    let id = submitted["id"].as_i64().unwrap();
    assert!(submitted.get("samples").is_some());
    assert!(
        submitted["heuristic"]["focused_errors"]
            .as_array()
            .unwrap()
            .len()
            <= 3
    );
    assert_eq!(
        req(
            &app,
            &c2,
            "GET",
            &format!("/api/submissions/{id}"),
            json!({})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let mut revised = input.clone();
    revised["parent_id"] = json!(id);
    assert_eq!(
        req(&app, &c2, "POST", "/api/submissions", revised.clone())
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let revision = ok(req(&app, &c1, "POST", "/api/submissions", revised.clone()).await);
    assert!(!revision["comparison"].is_null());
    let other = s
        .library
        .tasks
        .iter()
        .find(|t| t.exam == task.exam && t.skill == task.skill && t.id != task.id)
        .unwrap();
    revised["task_id"] = json!(other.id);
    assert_eq!(
        req(&app, &c1, "POST", "/api/submissions", revised).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        req(
            &app,
            &c2,
            "POST",
            "/api/reflections",
            json!({"submission_id":id,"reason":"grammar"})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    ok(req(
        &app,
        &c1,
        "POST",
        "/api/reflections",
        json!({"submission_id":id,"reason":"grammar"}),
    )
    .await);
    assert_eq!(
        ok(req(&app, &c1, "GET", "/api/dashboard", json!({})).await)["profile"]["diagnostic_done"],
        false
    );
    for skill in ["listening", "reading"] {
        let test = ok(req(
            &app,
            &c1,
            "POST",
            "/api/tests",
            json!({"exam":"toeic","skill":skill,"mode":"diagnostic"}),
        )
        .await);
        ok(req(
            &app,
            &c1,
            "POST",
            &format!("/api/tests/{}/submit", test["attempt_id"]),
            json!({"answers":{}}),
        )
        .await);
    }
    let speaking = s
        .library
        .tasks
        .iter()
        .find(|t| t.exam == task.exam && t.skill == Skill::Speaking)
        .unwrap();
    let speech=ok(req(&app,&c1,"POST","/api/submissions",json!({"task_id":speaking.id,"text":"I like my city because there are many interesting parks and places to visit with friends.","duration_sec":30,"diagnostic":true})).await);
    assert!(speech["heuristic"]["criteria"]["pronunciation"].is_null());
    assert_eq!(
        ok(req(&app, &c1, "GET", "/api/dashboard", json!({})).await)["profile"]["diagnostic_done"],
        true
    );
}

#[tokio::test]
async fn full_mock_refuses_insufficient_library() {
    let (mut s, _, c1, _) = setup();
    let (lib, _) = Library::load(
        &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/library"),
    );
    s.library = Arc::new(lib);
    let app = api::router(s);
    assert_eq!(
        req(
            &app,
            &c1,
            "POST",
            "/api/tests",
            json!({"exam":"toeic","skill":"reading","mode":"full"})
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
}
