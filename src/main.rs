mod ai;
mod api;
mod auth;
mod cjk;
mod config;
mod content;
mod courses;
mod db;
mod grammar;
mod ja;
mod ko;
mod learning;
mod method;
mod production;
mod reading;
#[cfg(test)]
mod regression;
mod reports;
mod roadmap;
mod scoring;
mod speech;
mod srs;
mod tests_api;
mod timer;
mod topics;
mod youtube;
mod zh;

use std::{process::ExitCode, sync::Arc};

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt::init();
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Lỗi: {error:#}");
            ExitCode::FAILURE
        }
    }
}

async fn run() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let command = args.first().map(String::as_str).unwrap_or("serve");
    if args.len() > 1 || !matches!(command, "serve" | "validate" | "stats" | "--help" | "-h") {
        anyhow::bail!("Cách dùng: exam_english [serve|validate|stats]");
    }
    if matches!(command, "--help" | "-h") {
        println!(
            "exam_english [serve|validate|stats]\nEnv: PORT, DB_PATH, CONTENT_DIR, COOKIE_SECURE"
        );
        return Ok(());
    }
    let config = config::Config::from_env();
    let (library, report) = content::Library::load(&config.content_dir);
    for warning in &report.warnings {
        eprintln!("Cảnh báo: {warning}");
    }
    for error in &report.errors {
        eprintln!("Lỗi nội dung: {error}");
    }
    println!(
        "{} file; {} item; {} câu hỏi; {} task; {} từ; {} bài học; {} liên kết ngoài; {} lỗi; {} cảnh báo",
        report.files,
        library.items.len(),
        library
            .items
            .iter()
            .map(|i| i.questions.len())
            .sum::<usize>(),
        library.tasks.len(),
        library.words.len(),
        library.lessons.len(),
        library.resources.len(),
        report.errors.len(),
        report.warnings.len()
    );
    if command != "serve" {
        println!(
            "Game ngữ pháp: {} chủ điểm; {} câu",
            library.grammar_topics.len(),
            library.grammar_exercises.len()
        );
        println!(
            "Thứ tự nét (tập viết): {}",
            ["zh", "ja", "ko"]
                .map(|l| format!("{l} {} chữ", library.strokes.get(l).map_or(0, |t| t.len())))
                .join("; ")
        );
        println!(
            "Kho từ vựng (EnglishMoMo + tự soạn): {} khóa; {} bài; {} mục từ",
            library.courses.len(),
            library.course_lessons.len(),
            library.course_words.len()
        );
        println!(
            "Chủ đề: {} lĩnh vực; {} chủ đề; {} liên kết; {} bài Nghe/Đọc và {} task Viết/Nói nền tảng",
            library.topic_domains.len(),
            library.topics.len(),
            library.topic_links.len(),
            library.items.iter().filter(|i| i.foundation).count(),
            library.tasks.iter().filter(|t| t.foundation).count()
        );
        let zh_words: Vec<_> = library
            .course_words
            .iter()
            .filter(|w| !w.is_handwriting())
            .filter_map(|w| w.zh.as_ref())
            .collect();
        println!(
            "Tiếng Trung: {} từ HSK ({} draft chưa rà soát); {} chữ trong bảng chữ",
            zh_words.len(),
            zh_words.iter().filter(|z| z.status == "draft").count(),
            library.zh_chars.len()
        );
        let ja_blocks: Vec<_> = library
            .course_words
            .iter()
            .filter_map(|w| w.ja.as_ref())
            .collect();
        let (ja_kanji_cards, ja_words): (Vec<&courses::JaWord>, Vec<&courses::JaWord>) =
            ja_blocks.into_iter().partition(|j| j.is_kanji());
        println!(
            "Tiếng Nhật: {} từ JLPT ({} draft chưa rà soát); {} thẻ kanji; {} chữ trong bảng kanji ({} draft, thiếu {} chữ dùng trong từ N5–N3); {} item JLPT ({} draft chưa rà soát)",
            ja_words.len(),
            ja_words
                .iter()
                .filter(|j| j.status.as_deref() == Some("draft"))
                .count(),
            ja_kanji_cards.len(),
            library.ja_kanji.len(),
            library
                .ja_kanji
                .iter()
                .filter(|k| k.status == "draft")
                .count(),
            ja::validate::missing_kanji(&library).len(),
            library
                .items
                .iter()
                .filter(|i| i.exam == content::Exam::Jlpt)
                .count(),
            library
                .items
                .iter()
                .filter(|i| i.exam == content::Exam::Jlpt && i.status.as_deref() == Some("draft"))
                .count()
        );
        let ko_words: Vec<_> = library
            .course_words
            .iter()
            .filter_map(|w| w.ko.as_ref())
            .collect();
        let ko_items: Vec<_> = library
            .items
            .iter()
            .filter(|i| i.exam == content::Exam::Topik)
            .collect();
        println!(
            "Tiếng Hàn: {} từ TOPIK ({} draft chưa rà soát); {} item TOPIK ({} draft chưa rà soát)",
            ko_words.len(),
            ko_words.iter().filter(|k| k.status == "draft").count(),
            ko_items.len(),
            ko_items
                .iter()
                .filter(|i| i.status.as_deref() == Some("draft"))
                .count()
        );
        for (section, count, questions) in library.stats() {
            println!("{section:<28} {count:>4} bài/từ   {questions:>4} câu");
        }
    }
    anyhow::ensure!(
        report.errors.is_empty(),
        "nội dung chưa hợp lệ; sửa lỗi trước khi chạy"
    );
    if command == "serve" {
        let db = db::Db::open(&config.db_path)?;
        let port = config.port;
        let state = api::AppState::new(db, Arc::new(library), config)?;
        let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await?;
        println!("Mở http://127.0.0.1:{port}");
        axum::serve(
            listener,
            api::router(state).into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    }
    Ok(())
}
