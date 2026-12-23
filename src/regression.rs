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
        crate::db::set_profile(&c, id, "toeic", 750.0, 45);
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
async fn static_assets_revalidate_with_etag() {
    let (_, app, _, _) = setup();
    let get = |inm: Option<String>| {
        let mut r = Request::builder().uri("/app.js");
        if let Some(tag) = inm {
            r = r.header("if-none-match", tag);
        }
        app.clone().oneshot(r.body(Body::empty()).unwrap())
    };
    let first = get(None).await.unwrap();
    assert_eq!(first.status(), StatusCode::OK);
    assert_eq!(first.headers()["cache-control"], "no-cache");
    let tag = first.headers()["etag"].to_str().unwrap().to_owned();
    let again = get(Some(tag.clone())).await.unwrap();
    assert_eq!(again.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(again.headers()["etag"], tag.as_str());
    assert!(to_bytes(again.into_body(), 16).await.unwrap().is_empty());
    let stale = get(Some("\"0\"".into())).await.unwrap();
    assert_eq!(stale.status(), StatusCode::OK);
}

#[tokio::test]
async fn study_time_custom_srs_and_required_evidence() {
    let (s, app, c1, c2) = setup();
    ok(req(&app,&c1,"POST","/api/srs",json!({"word":"an authored study phrase","meaning_vi":"cụm tự học","exam":"toeic","context":"A phrase from my reading."})).await);
    let cards = ok(req(&app, &c1, "GET", "/api/srs?exam=toeic", json!({})).await);
    assert_eq!(cards["cards"].as_array().unwrap().len(), 2);
    assert_eq!(cards["cards"][0]["entry"]["meaning_vi"], "cụm tự học");
    assert!(
        ok(req(&app, &c2, "GET", "/api/srs?exam=toeic", json!({})).await)["cards"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(
        ok(req(&app, &c1, "GET", "/api/srs?exam=ielts", json!({})).await)["cards"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    let material = s
        .library
        .items
        .iter()
        .find(|it| it.skill == Skill::Reading && !it.passages.is_empty())
        .unwrap();
    let session = ok(req(
        &app,
        &c1,
        "POST",
        "/api/study",
        json!({"item_id":material.id,"mode":"extensive"}),
    )
    .await);
    let id = session["id"].as_i64().unwrap();
    assert_eq!(
        req(
            &app,
            &c2,
            "POST",
            &format!("/api/study/{id}/finish"),
            json!({"seconds":5})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    s.db.conn()
        .execute(
            "UPDATE study_sessions SET started_at=unixepoch('now')-10 WHERE id=?1",
            [id],
        )
        .unwrap();
    let result = ok(req(
        &app,
        &c1,
        "POST",
        &format!("/api/study/{id}/finish"),
        json!({"seconds":9999}),
    )
    .await);
    assert!((10..=11).contains(&result["seconds"].as_i64().unwrap()));
    assert_eq!(
        result,
        ok(req(
            &app,
            &c1,
            "POST",
            &format!("/api/study/{id}/finish"),
            json!({"seconds":9999})
        )
        .await)
    );
    let activity: i64 =
        s.db.conn()
            .query_row("SELECT seconds FROM activity WHERE user_id=1", [], |r| {
                r.get(0)
            })
            .unwrap();
    assert_eq!(activity, result["seconds"].as_i64().unwrap());
    let practice = ok(req(
        &app,
        &c1,
        "POST",
        "/api/practice",
        json!({"exam":"toeic","skill":"reading","section":"part7_single","mode":"drill"}),
    )
    .await);
    let url = format!("/api/practice/{}/submit", practice["attempt_id"]);
    assert_eq!(
        req(&app, &c1, "POST", &url, json!({"answers":{}})).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        req(&app, &c1, "POST", &url, json!({"answers":{},"evidence":{}}))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let item = s
        .library
        .item(practice["item"]["id"].as_str().unwrap())
        .unwrap();
    let evidence: serde_json::Map<_, _> = item
        .questions
        .iter()
        .map(|q| (q.id.clone(), json!("a")))
        .collect();
    let result = ok(req(
        &app,
        &c1,
        "POST",
        &url,
        json!({"answers":{},"evidence":evidence}),
    )
    .await);
    assert!(
        result["feedback"]
            .as_array()
            .unwrap()
            .iter()
            .all(|f| f["evidence_match"] == false)
    );
}

#[tokio::test]
async fn combined_mock_locks_future_and_completed_sections() {
    let (s, app, c1, _) = setup();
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
    let listening = s
        .library
        .item(
            items.iter().find(|i| i["skill"] == "listening").unwrap()["id"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
    let reading = s
        .library
        .item(
            items.iter().find(|i| i["skill"] == "reading").unwrap()["id"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
    let answers = json!({listening.id.clone():{listening.questions[0].id.clone():"A"},reading.id.clone():{reading.questions[0].id.clone():"B"}});
    let saved = ok(req(
        &app,
        &c1,
        "PUT",
        &format!("/api/tests/{id}/draft"),
        json!({"answers":answers}),
    )
    .await);
    assert!(saved["answers"].get(&reading.id).is_none());
    s.db.conn()
        .execute(
            "UPDATE attempts SET deadline=unixepoch('now')+4499 WHERE id=?1",
            [id],
        )
        .unwrap();
    let changed = json!({listening.id.clone():{listening.questions[0].id.clone():"D"},reading.id.clone():{reading.questions[0].id.clone():"B"}});
    let saved = ok(req(
        &app,
        &c1,
        "PUT",
        &format!("/api/tests/{id}/draft"),
        json!({"answers":changed}),
    )
    .await);
    assert_eq!(
        saved["answers"][&listening.id][&listening.questions[0].id],
        "A"
    );
    assert_eq!(saved["answers"][&reading.id][&reading.questions[0].id], "B");
    assert_eq!(
        req(
            &app,
            &c1,
            "POST",
            &format!("/api/tests/{id}/audio"),
            json!({"item_id":listening.id})
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
}

#[test]
fn imported_markdown_never_renders_active_content() {
    let html = crate::content::render_markdown(
        "# Lesson\n\n<script>alert(1)</script>\n\n[bad](javascript:alert%281%29) ![label](data:image/svg+xml,bad)\n\n**bold**",
    );
    assert!(!html.contains("<script"));
    assert!(!html.contains("href=\"javascript:"));
    assert!(!html.contains("<img"));
    assert!(html.contains("<h1>Lesson</h1>") && html.contains("<strong>bold</strong>"));
}

#[tokio::test]
async fn shared_pronunciation_is_available_for_ielts_without_diagnostic_contamination() {
    let (s, app, c1, _) = setup();
    crate::db::set_profile(&s.db.conn(), 1, "ielts", 6.5, 45);
    let resources = ok(req(
        &app,
        &c1,
        "GET",
        "/api/study?exam=ielts&skill=reading&level=1",
        json!({}),
    )
    .await);
    assert!(
        resources["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["id"].as_str().unwrap().starts_with("extensive-"))
    );
    let tasks = ok(req(
        &app,
        &c1,
        "GET",
        "/api/tasks?exam=ielts&skill=speaking",
        json!({}),
    )
    .await);
    let task = tasks["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["shared"] == true)
        .unwrap();
    assert_eq!(task["exam"], "ielts");
    let payload = json!({"task_id":task["id"],"text":"Please read these words aloud.","duration_sec":20,"diagnostic":true});
    assert_eq!(
        req(&app, &c1, "POST", "/api/submissions", payload.clone())
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let mut payload = payload;
    payload["diagnostic"] = json!(false);
    payload["self_review"] = json!("00:03: check final s");
    let result = ok(req(&app, &c1, "POST", "/api/submissions", payload).await);
    assert_eq!(result["task"]["exam"], "ielts");
    let saved = ok(req(
        &app,
        &c1,
        "GET",
        &format!("/api/submissions/{}", result["id"]),
        json!({}),
    )
    .await);
    assert_eq!(saved["task"]["exam"], "ielts");
    assert_eq!(saved["heuristic"]["self_review"], "00:03: check final s");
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
    // A learner who has seen the model answer can no longer use that task as a blind diagnostic.
    ok(req(
        &app,
        &c2,
        "GET",
        &format!("/api/tasks/{}/model", task.id),
        json!({}),
    )
    .await);
    let mut seen = input.clone();
    seen["task_id"] = json!(task.id);
    let refused = req(&app, &c2, "POST", "/api/submissions", seen).await;
    assert_eq!(refused.0, StatusCode::BAD_REQUEST);
    assert!(refused.1["error"].as_str().unwrap().contains("bài mẫu"));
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
        .find(|t| {
            t.exam == task.exam && t.skill == Skill::Speaking && !t.id.starts_with("pronunciation-")
        })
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

#[tokio::test]
async fn jlpt_profile_stays_out_of_english_and_chinese_branches() {
    let (_s, app, a, _) = setup();
    let get = |url: &'static str| {
        let (app, a) = (app.clone(), a.clone());
        async move { ok(req(&app, &a, "GET", url, Value::Null).await) }
    };
    ok(req(
        &app,
        &a,
        "PUT",
        "/api/profile",
        json!({"exam":"jlpt","target":5,"daily_minutes":30}),
    )
    .await);
    let courses = get("/api/courses").await;
    assert_eq!(courses["lang"], "ja");
    let kinds: Vec<&str> = courses["courses"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["kind"].as_str().unwrap())
        .collect();
    assert!(
        kinds.contains(&"word") && kinds.contains(&"kanji"),
        "{kinds:?}"
    );
    assert!(
        get("/api/courses?lang=en").await["courses"][0]
            .get("kind")
            .is_none()
    );
    assert_eq!(get("/api/ja/levels").await["kanji"]["日"], 5);
    // Kanji cards get their own question kind, never the English typing branch.
    let session = ok(req(
        &app,
        &a,
        "POST",
        "/api/course-sessions",
        json!({"mode":"learn","lesson_id":"jlpt-kanji-n5-l01"}),
    )
    .await);
    let url = format!("/api/course-sessions/{}", session["id"]);
    let question = ok(req(&app, &a, "GET", &url, Value::Null).await);
    assert_eq!(question["question"]["kind"], "kanji2vi");
    assert_eq!(question["question"]["lang"], "ja");
    let catalog = get("/api/catalog?exam=jlpt").await;
    assert!(
        catalog["sections"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["section"] == "g_kumitate" && s["levels"]["5"].as_u64() >= Some(1))
    );
    assert_eq!(
        req(
            &app,
            &a,
            "GET",
            "/api/catalog?exam=jlpt&jlpt_level=6",
            Value::Null
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let star = ok(req(
        &app,
        &a,
        "POST",
        "/api/practice",
        json!({"exam":"jlpt","skill":"reading","section":"g_kumitate"}),
    )
    .await);
    assert!(star["item"]["questions"][0].get("star_order").is_none());
    let practice = ok(req(
        &app,
        &a,
        "POST",
        "/api/practice",
        json!({"exam":"jlpt","skill":"reading","section":"r_tanbun","jlpt_level":5,"item_id":"jlpt-n5-r-tanbun-sample-01"}),
    )
    .await);
    let url = format!("/api/practice/{}/submit", practice["attempt_id"]);
    let result = ok(req(
        &app,
        &a,
        "POST",
        &url,
        json!({"answers":{"q1":"2"},"evidence":{"q1":"こうえんで　ごはんを　食べました。"}}),
    )
    .await);
    assert_eq!(result["correct"], 1);
    assert_eq!(result["reading_unit"], "char");
    assert_eq!(result["score"]["value"], 120.0);
    // JLPT mini is its own paper; the legacy daily plan stays English-only and prediction is
    // JLPT's own, never IELTS overall.
    assert_eq!(
        req(
            &app,
            &a,
            "POST",
            "/api/tests",
            json!({"exam":"jlpt","skill":"general","mode":"mini"})
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        req(&app, &a, "GET", "/api/plan", Value::Null).await.0,
        StatusCode::BAD_REQUEST
    );
    let summary = get("/api/reports/summary").await;
    assert!(
        summary["prediction"]["scale"]
            .as_str()
            .unwrap()
            .starts_with("JLPT"),
        "{}",
        summary["prediction"]
    );
    let langs: Vec<&str> = summary["time"]["by_lang"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["lang"].as_str().unwrap())
        .collect();
    assert_eq!(langs, ["en", "zh", "ja"]);
    assert!(get("/api/speech/status").await["langs"]["ja"].is_boolean());
    // No local engine in tests: warm has nothing to start and answers at once.
    let started = std::time::Instant::now();
    let (status, _) = req(&app, &a, "POST", "/api/speech/warm", json!({"lang":"ja"})).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(started.elapsed() < std::time::Duration::from_secs(1));
}
