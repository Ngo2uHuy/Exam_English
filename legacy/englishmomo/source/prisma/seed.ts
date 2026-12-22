import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { upsertCourse, upsertLesson, upsertWord, type WordInput } from "../src/lib/content";

const db = new PrismaClient();

type W = [string, string, string, string, string, string];

interface LessonSeed {
  title: string;
  subtitle: string;
  emoji: string;
  words: W[];
}
interface CourseSeed {
  slug: string;
  title: string;
  goal: string;
  description: string;
  lessons: LessonSeed[];
}

const toWord = ([term, ipa, partOfSpeech, meaningVi, exampleEn, exampleVi]: W): WordInput => ({
  term,
  ipa,
  partOfSpeech,
  meaningVi,
  exampleEn,
  exampleVi,
});

const courses: CourseSeed[] = [
  {
    slug: "tu-vung-nen-tang",
    title: "Từ vựng nền tảng",
    goal: "Củng cố nền tảng tiếng Anh",
    description: "Từ vựng thiết yếu hằng ngày",
    lessons: [
      {
        title: "Family & Friends",
        subtitle: "Gia đình và bạn bè",
        emoji: "👨‍👩‍👧",
        words: [
          ["family", "/ˈfæməli/", "noun", "gia đình", "My family lives in Hanoi.", "Gia đình tôi sống ở Hà Nội."],
          ["friend", "/frend/", "noun", "bạn bè", "She is my best friend.", "Cô ấy là bạn thân nhất của tôi."],
          ["neighbor", "/ˈneɪbər/", "noun", "hàng xóm", "Our neighbor is very kind.", "Hàng xóm của chúng tôi rất tốt bụng."],
          ["parent", "/ˈperənt/", "noun", "cha hoặc mẹ", "Each parent came to the meeting.", "Mỗi phụ huynh đều đến buổi họp."],
          ["sibling", "/ˈsɪblɪŋ/", "noun", "anh chị em ruột", "I have one sibling, a younger brother.", "Tôi có một anh chị em ruột, là em trai."],
          ["cousin", "/ˈkʌzn/", "noun", "anh chị em họ", "My cousin visits us every summer.", "Anh họ của tôi đến thăm chúng tôi mỗi mùa hè."],
          ["grandmother", "/ˈɡrænmʌðər/", "noun", "bà", "My grandmother cooks delicious soup.", "Bà tôi nấu món súp rất ngon."],
          ["married", "/ˈmærid/", "adjective", "đã kết hôn", "They got married last year.", "Họ đã kết hôn vào năm ngoái."],
          ["introduce", "/ˌɪntrəˈduːs/", "verb", "giới thiệu", "Let me introduce my teacher.", "Để tôi giới thiệu giáo viên của tôi."],
          ["together", "/təˈɡeðər/", "adverb", "cùng nhau", "We study together every evening.", "Chúng tôi học cùng nhau mỗi tối."],
        ],
      },
      {
        title: "Food & Drink",
        subtitle: "Đồ ăn và thức uống",
        emoji: "🍜",
        words: [
          ["breakfast", "/ˈbrekfəst/", "noun", "bữa sáng", "I eat breakfast at seven.", "Tôi ăn sáng lúc bảy giờ."],
          ["vegetable", "/ˈvedʒtəbl/", "noun", "rau củ", "Eat more vegetables every day.", "Hãy ăn nhiều rau củ hơn mỗi ngày."],
          ["fruit", "/fruːt/", "noun", "trái cây", "Mango is my favorite fruit.", "Xoài là loại trái cây tôi thích nhất."],
          ["delicious", "/dɪˈlɪʃəs/", "adjective", "ngon", "This soup is delicious.", "Món súp này rất ngon."],
          ["hungry", "/ˈhʌŋɡri/", "adjective", "đói", "I am hungry after school.", "Tôi đói sau giờ học."],
          ["thirsty", "/ˈθɜːrsti/", "adjective", "khát", "He felt thirsty after running.", "Anh ấy thấy khát sau khi chạy."],
          ["recipe", "/ˈresəpi/", "noun", "công thức nấu ăn", "She shared her cake recipe.", "Cô ấy chia sẻ công thức làm bánh của mình."],
          ["cook", "/kʊk/", "verb", "nấu ăn", "I cook dinner for my family.", "Tôi nấu bữa tối cho gia đình."],
          ["spicy", "/ˈspaɪsi/", "adjective", "cay", "This noodle dish is too spicy.", "Món mì này cay quá."],
          ["snack", "/snæk/", "noun", "đồ ăn vặt", "I bring a snack to class.", "Tôi mang đồ ăn vặt đến lớp."],
        ],
      },
    ],
  },
  {
    slug: "ielts-khoi-dong",
    title: "IELTS khởi động",
    goal: "Làm quen từ vựng học thuật",
    description: "Từ vựng chủ đề IELTS",
    lessons: [
      {
        title: "Environment",
        subtitle: "Môi trường",
        emoji: "🌳",
        words: [
          ["pollution", "/pəˈluːʃn/", "noun", "sự ô nhiễm", "Air pollution is a serious problem.", "Ô nhiễm không khí là một vấn đề nghiêm trọng."],
          ["climate", "/ˈklaɪmət/", "noun", "khí hậu", "The climate here is warm and humid.", "Khí hậu ở đây ấm và ẩm."],
          ["recycle", "/ˌriːˈsaɪkl/", "verb", "tái chế", "We recycle paper and plastic.", "Chúng tôi tái chế giấy và nhựa."],
          ["pollute", "/pəˈluːt/", "verb", "làm ô nhiễm", "Factories can pollute rivers.", "Nhà máy có thể làm ô nhiễm sông ngòi."],
          ["protect", "/prəˈtekt/", "verb", "bảo vệ", "We must protect forests.", "Chúng ta phải bảo vệ rừng."],
          ["endangered", "/ɪnˈdeɪndʒərd/", "adjective", "có nguy cơ tuyệt chủng", "The tiger is an endangered animal.", "Hổ là loài động vật có nguy cơ tuyệt chủng."],
          ["renewable", "/rɪˈnuːəbl/", "adjective", "có thể tái tạo", "Solar power is renewable energy.", "Điện mặt trời là năng lượng tái tạo."],
          ["waste", "/weɪst/", "noun", "rác thải, sự lãng phí", "Reduce food waste at home.", "Hãy giảm lãng phí thực phẩm ở nhà."],
          ["habitat", "/ˈhæbɪtæt/", "noun", "môi trường sống", "Forests are the habitat of many birds.", "Rừng là môi trường sống của nhiều loài chim."],
          ["sustainable", "/səˈsteɪnəbl/", "adjective", "bền vững", "We need sustainable farming.", "Chúng ta cần nền nông nghiệp bền vững."],
        ],
      },
      {
        title: "Education",
        subtitle: "Giáo dục",
        emoji: "🎓",
        words: [
          ["curriculum", "/kəˈrɪkjələm/", "noun", "chương trình giảng dạy", "The school updated its curriculum.", "Nhà trường đã cập nhật chương trình giảng dạy."],
          ["scholarship", "/ˈskɑːlərʃɪp/", "noun", "học bổng", "She won a scholarship to study abroad.", "Cô ấy giành học bổng đi du học."],
          ["graduate", "/ˈɡrædʒuət/", "verb", "tốt nghiệp", "He will graduate in June.", "Anh ấy sẽ tốt nghiệp vào tháng Sáu."],
          ["tuition", "/tuˈɪʃn/", "noun", "học phí", "Tuition is expensive in some countries.", "Học phí đắt ở một số quốc gia."],
          ["lecture", "/ˈlektʃər/", "noun", "bài giảng", "The lecture lasted two hours.", "Bài giảng kéo dài hai giờ."],
          ["assignment", "/əˈsaɪnmənt/", "noun", "bài tập được giao", "I finished my assignment late at night.", "Tôi làm xong bài tập vào đêm muộn."],
          ["compulsory", "/kəmˈpʌlsəri/", "adjective", "bắt buộc", "English is compulsory in many schools.", "Tiếng Anh là môn bắt buộc ở nhiều trường."],
          ["literacy", "/ˈlɪtərəsi/", "noun", "khả năng đọc viết", "Literacy rates have risen.", "Tỷ lệ biết chữ đã tăng lên."],
          ["discipline", "/ˈdɪsəplɪn/", "noun", "kỷ luật", "Good study needs discipline.", "Học tốt cần có kỷ luật."],
          ["knowledge", "/ˈnɑːlɪdʒ/", "noun", "kiến thức", "Reading increases your knowledge.", "Đọc sách làm tăng kiến thức của bạn."],
        ],
      },
    ],
  },
  {
    slug: "cum-tu-thong-dung",
    title: "Cụm từ thông dụng",
    goal: "Nói tự nhiên hơn",
    description: "Collocations & phrasal verbs",
    lessons: [
      {
        title: "Everyday Phrasal Verbs",
        subtitle: "Cụm động từ hằng ngày",
        emoji: "🏃",
        words: [
          ["wake up", "/weɪk ʌp/", "phrasal verb", "thức dậy", "I wake up at six every day.", "Tôi thức dậy lúc sáu giờ mỗi ngày."],
          ["get up", "/ɡet ʌp/", "phrasal verb", "ngồi dậy, rời giường", "He gets up early on Sundays.", "Anh ấy dậy sớm vào Chủ nhật."],
          ["turn on", "/tɜːrn ɑːn/", "phrasal verb", "bật (thiết bị)", "Please turn on the light.", "Làm ơn bật đèn lên."],
          ["turn off", "/tɜːrn ɔːf/", "phrasal verb", "tắt (thiết bị)", "Turn off your phone in class.", "Hãy tắt điện thoại trong lớp."],
          ["look for", "/lʊk fɔːr/", "phrasal verb", "tìm kiếm", "I am looking for my keys.", "Tôi đang tìm chìa khóa của mình."],
          ["give up", "/ɡɪv ʌp/", "phrasal verb", "từ bỏ", "Never give up on your dreams.", "Đừng bao giờ từ bỏ ước mơ."],
          ["find out", "/faɪnd aʊt/", "phrasal verb", "tìm ra, phát hiện", "I want to find out the truth.", "Tôi muốn tìm ra sự thật."],
          ["pick up", "/pɪk ʌp/", "phrasal verb", "đón, nhặt lên", "I will pick you up at eight.", "Tôi sẽ đón bạn lúc tám giờ."],
          ["put on", "/pʊt ɑːn/", "phrasal verb", "mặc vào", "Put on your coat, it is cold.", "Mặc áo khoác vào đi, trời lạnh."],
          ["run out of", "/rʌn aʊt əv/", "phrasal verb", "hết sạch", "We ran out of milk.", "Chúng tôi hết sữa rồi."],
        ],
      },
      {
        title: "Common Collocations",
        subtitle: "Cụm từ kết hợp thông dụng",
        emoji: "💬",
        words: [
          ["make a decision", "/meɪk ə dɪˈsɪʒn/", "collocation", "đưa ra quyết định", "You must make a decision today.", "Bạn phải đưa ra quyết định hôm nay."],
          ["take a break", "/teɪk ə breɪk/", "collocation", "nghỉ giải lao", "Let us take a break for ten minutes.", "Chúng ta nghỉ giải lao mười phút nhé."],
          ["do homework", "/duː ˈhoʊmwɜːrk/", "collocation", "làm bài tập về nhà", "I do homework after dinner.", "Tôi làm bài tập về nhà sau bữa tối."],
          ["have a look", "/hæv ə lʊk/", "collocation", "xem qua, nhìn thử", "Have a look at this photo.", "Xem thử bức ảnh này đi."],
          ["catch a cold", "/kætʃ ə koʊld/", "collocation", "bị cảm lạnh", "She caught a cold in the rain.", "Cô ấy bị cảm vì đi mưa."],
          ["pay attention", "/peɪ əˈtenʃn/", "collocation", "chú ý", "Please pay attention to the teacher.", "Hãy chú ý nghe giáo viên giảng."],
          ["keep in touch", "/kiːp ɪn tʌtʃ/", "collocation", "giữ liên lạc", "Let us keep in touch by email.", "Hãy giữ liên lạc qua email nhé."],
          ["make progress", "/meɪk ˈprɑːɡres/", "collocation", "tiến bộ", "You are making great progress.", "Bạn đang tiến bộ rất nhiều."],
          ["take care of", "/teɪk ker əv/", "collocation", "chăm sóc", "She takes care of her little sister.", "Cô ấy chăm sóc em gái nhỏ."],
          ["save time", "/seɪv taɪm/", "collocation", "tiết kiệm thời gian", "Taking the bus can save time.", "Đi xe buýt có thể tiết kiệm thời gian."],
        ],
      },
    ],
  },
];

async function main() {
  for (const [ci, c] of courses.entries()) {
    const course = await upsertCourse(db, {
      slug: c.slug,
      title: c.title,
      goal: c.goal,
      description: c.description,
      order: ci,
    });
    // Bỏ các bài cũ không còn trong seed (đã đổi tên).
    await db.lesson.deleteMany({ where: { courseId: course.id, title: { notIn: c.lessons.map((l) => l.title) } } });
    for (const [li, l] of c.lessons.entries()) {
      const lesson = await upsertLesson(db, course.id, l.title, li, { subtitle: l.subtitle, emoji: l.emoji });
      for (const w of l.words) await upsertWord(db, lesson.id, toWord(w));
    }
  }
  // Tài khoản dùng thử cục bộ; không đổi mật khẩu nếu đã tồn tại.
  await db.user.upsert({
    where: { email: "admin" },
    create: { email: "admin", name: "Admin", passwordHash: await bcrypt.hash("123", 10) },
    update: {},
  });
  console.log(`Seed xong: ${await db.course.count()} khóa, ${await db.word.count()} từ.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
