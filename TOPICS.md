# Độ phủ chủ đề — 2026-12-22

Nguồn: taxonomy và nội dung tự soạn trong `content/topics/`; báo cáo tái tạo bằng `node scripts/topics_report.cjs`. API `/api/topics/coverage` tính lại từ library đã validate khi chạy.

- 32 lĩnh vực, 160 chủ đề; 160/160 có ít nhất 15 từ/cụm và đủ Nghe–Đọc–Viết–Nói.
- Mới tự soạn: 320 bài Nghe/Đọc ngắn (640 câu), 320 task Viết/Nói (320 bài mẫu), 1.120 entry từ vựng trong 192 bài từ vựng.
- 320 từ nền: mỗi lĩnh vực có 10 entry dùng lại cùng ID cho năm chủ đề; thêm 5 cụm riêng/chủ đề (800 entry). Một entry học qua nhiều chủ đề chỉ có một lịch FSRS cho mỗi tài khoản.
- Liên kết gốc được rà soát riêng: 30 bài từ vựng EnglishMoMo, 23 entry từ gốc, 18 bài/task bản địa. Các liên kết này không được đếm thành nội dung mới.
- Level của gói ngắn: 2 cho ngữ cảnh quen thuộc; 3 cho học thuật/kỹ thuật cần khái niệm bổ trợ. Bộ lọc hỗ trợ 1–5; không gắn level cao chỉ vì chủ đề có thuật ngữ. Không khẳng định mỗi chủ đề đã có năm phiên bản độ khó.
- Đây là bài nền tảng dùng chung, không phải bộ đề chuẩn hóa. Bài ngắn không tạo band/điểm thi, không cập nhật chẩn đoán/mastery và không vào pool đề thi thử.

| Lĩnh vực | Chủ đề đủ gói | Từ/cụm (min–max/chủ đề) | Bài LR mới | Task WS mới | Liên kết gốc |
|---|---:|---:|---:|---:|---:|
| Gia đình và các mối quan hệ | 5/5 | 15–17 | 10 | 10 | 3 |
| Thói quen và đời sống cá nhân | 5/5 | 15–15 | 10 | 10 | 1 |
| Ăn uống và dinh dưỡng | 5/5 | 15–15 | 10 | 10 | 2 |
| Nhà ở và đô thị | 5/5 | 15–15 | 10 | 10 | 2 |
| Mua sắm và dịch vụ | 5/5 | 15–15 | 10 | 10 | 2 |
| Du lịch và trải nghiệm văn hóa | 5/5 | 15–16 | 10 | 10 | 3 |
| Giao thông và logistics | 5/5 | 15–16 | 10 | 10 | 3 |
| Học tập và phương pháp học | 5/5 | 15–16 | 10 | 10 | 2 |
| Đại học và nghiên cứu | 5/5 | 15–16 | 10 | 10 | 3 |
| Công việc và nghề nghiệp | 5/5 | 15–16 | 10 | 10 | 4 |
| Văn phòng và nhân sự | 5/5 | 15–16 | 10 | 10 | 4 |
| Kinh doanh và khởi nghiệp | 5/5 | 15–15 | 10 | 10 | 2 |
| Marketing và bán hàng | 5/5 | 15–16 | 10 | 10 | 3 |
| Tài chính và ngân hàng | 5/5 | 15–15 | 10 | 10 | 3 |
| Kinh tế và thương mại quốc tế | 5/5 | 15–16 | 10 | 10 | 2 |
| Pháp luật và hành chính | 5/5 | 15–16 | 10 | 10 | 2 |
| Y tế và sức khỏe | 5/5 | 15–15 | 10 | 10 | 1 |
| Tâm lý và đời sống tinh thần | 5/5 | 15–16 | 10 | 10 | 2 |
| Thể thao và vận động | 5/5 | 15–16 | 10 | 10 | 3 |
| Công nghệ và phần mềm | 5/5 | 15–15 | 10 | 10 | 2 |
| Báo chí và truyền thông số | 5/5 | 15–16 | 10 | 10 | 2 |
| Khoa học tự nhiên | 5/5 | 15–15 | 10 | 10 | 0 |
| Môi trường và khí hậu | 5/5 | 15–15 | 10 | 10 | 1 |
| Năng lượng và phát triển bền vững | 5/5 | 15–16 | 10 | 10 | 2 |
| Nông nghiệp và sản xuất thực phẩm | 5/5 | 15–16 | 10 | 10 | 2 |
| Công nghiệp và kỹ thuật | 5/5 | 15–15 | 10 | 10 | 1 |
| Kiến trúc và xây dựng | 5/5 | 15–15 | 10 | 10 | 1 |
| Nghệ thuật và giải trí | 5/5 | 15–16 | 10 | 10 | 3 |
| Lịch sử và di sản | 5/5 | 15–16 | 10 | 10 | 3 |
| Xã hội và cộng đồng | 5/5 | 15–16 | 10 | 10 | 3 |
| Vũ trụ và tương lai | 5/5 | 15–16 | 10 | 10 | 2 |
| Giao tiếp và hợp tác quốc tế | 5/5 | 15–16 | 10 | 10 | 2 |

## Kiểm chất lượng nội dung

Ba file `scripts/topic-authoring/batch1.cjs` (1–12), `batch2.cjs` (13–24), `batch3.cjs` (25–32) lưu tình huống tự soạn; `core.cjs` lưu từ nền. Mỗi tình huống có năm cụm trong ngữ cảnh, nhận định được hỗ trợ, hai nhận định nhiễu, phương án nghe cũ/mới và lý do sửa. Generator chỉ đóng gói dữ liệu đã soạn, không tải hay tạo nội dung qua dịch vụ ngoài.

Đã rà soát toàn bộ 160 tình huống khi biên soạn; kiểm thêm mẫu đại diện ở cả 32 lĩnh vực: nghĩa của cụm, câu bằng chứng, giới hạn khẳng định, phương án cũ trong bài nghe và ngôn ngữ yêu cầu Viết/Nói. Không coi kiểm số lượng là kiểm định chất lượng của chuyên gia hoặc chuẩn hóa độ khó theo CEFR. Từ nền được chia sẻ có chủ ý; tình huống và cụm riêng không nhân bản theo tag.

Giới hạn: ví dụ tiếng Việt trong gói mới chú giải nghĩa của cụm trong câu, không phải bản dịch toàn câu; IPA để trống khi chưa có phiên âm được kiểm, dùng TTS có sẵn. Y tế/pháp luật/tài chính/kỹ thuật là bài ngôn ngữ có tình huống giả định và đường dẫn hỏi người có chuyên môn, không cung cấp chỉ dẫn điều trị, tư vấn pháp lý/đầu tư hay thao tác máy.

## Theo từng chủ đề

| ID | Chủ đề | Từ/cụm khác nghĩa | LR mới | WS mới | Liên kết gốc | Đủ gói |
|---|---|---:|---:|---:|---:|---|
| family.family-members | Thành viên gia đình | 17 | 2 | 2 | 3 | Có |
| family.friends | Bạn bè | 15 | 2 | 2 | 0 | Có |
| family.childcare | Chăm sóc trẻ em | 15 | 2 | 2 | 0 | Có |
| family.generations | Quan hệ giữa các thế hệ | 15 | 2 | 2 | 0 | Có |
| family.supporting-relatives | Hỗ trợ người thân | 15 | 2 | 2 | 0 | Có |
| daily-life.daily-routines | Lịch sinh hoạt | 15 | 2 | 2 | 1 | Có |
| daily-life.household-chores | Việc nhà | 15 | 2 | 2 | 0 | Có |
| daily-life.time-management | Quản lý thời gian | 15 | 2 | 2 | 0 | Có |
| daily-life.personal-budgets | Chi tiêu cá nhân | 15 | 2 | 2 | 0 | Có |
| daily-life.work-life-balance | Cân bằng công việc và cuộc sống | 15 | 2 | 2 | 0 | Có |
| food.grocery-shopping | Mua thực phẩm | 15 | 2 | 2 | 0 | Có |
| food.cooking | Nấu ăn | 15 | 2 | 2 | 1 | Có |
| food.eating-out | Ăn tại nhà hàng | 15 | 2 | 2 | 0 | Có |
| food.diets-and-nutrition | Chế độ ăn | 15 | 2 | 2 | 1 | Có |
| food.food-safety | An toàn thực phẩm | 15 | 2 | 2 | 0 | Có |
| housing.renting-a-home | Thuê nhà | 15 | 2 | 2 | 0 | Có |
| housing.buying-and-moving-home | Mua và chuyển nhà | 15 | 2 | 2 | 0 | Có |
| housing.household-utilities | Tiện ích sinh hoạt | 15 | 2 | 2 | 2 | Có |
| housing.neighbourhoods | Khu dân cư | 15 | 2 | 2 | 0 | Có |
| housing.green-living-spaces | Không gian sống xanh | 15 | 2 | 2 | 0 | Có |
| shopping.retail-stores | Cửa hàng bán lẻ | 15 | 2 | 2 | 0 | Có |
| shopping.online-shopping | Mua sắm trực tuyến | 15 | 2 | 2 | 0 | Có |
| shopping.returns-and-warranties | Đổi trả và bảo hành | 15 | 2 | 2 | 1 | Có |
| shopping.customer-service | Chăm sóc khách hàng | 15 | 2 | 2 | 1 | Có |
| shopping.payments-and-offers | Thanh toán và ưu đãi | 15 | 2 | 2 | 0 | Có |
| travel.planning-an-itinerary | Lập hành trình | 15 | 2 | 2 | 2 | Có |
| travel.booking-accommodation | Đặt phòng | 16 | 2 | 2 | 1 | Có |
| travel.sightseeing | Tham quan | 15 | 2 | 2 | 0 | Có |
| travel.travel-safety | An toàn khi đi xa | 15 | 2 | 2 | 0 | Có |
| travel.responsible-tourism | Du lịch có trách nhiệm | 15 | 2 | 2 | 0 | Có |
| transport.daily-commuting | Đi lại hằng ngày | 15 | 2 | 2 | 1 | Có |
| transport.public-transport | Phương tiện công cộng | 16 | 2 | 2 | 2 | Có |
| transport.road-safety | An toàn giao thông | 15 | 2 | 2 | 0 | Có |
| transport.freight-transport | Vận chuyển hàng hóa | 15 | 2 | 2 | 0 | Có |
| transport.supply-chains | Chuỗi cung ứng | 15 | 2 | 2 | 0 | Có |
| learning.schools | Trường học | 16 | 2 | 2 | 2 | Có |
| learning.study-habits | Thói quen học | 15 | 2 | 2 | 0 | Có |
| learning.libraries-and-resources | Thư viện và tài nguyên | 15 | 2 | 2 | 0 | Có |
| learning.exam-preparation | Chuẩn bị kỳ thi | 15 | 2 | 2 | 0 | Có |
| learning.lifelong-learning | Học suốt đời | 15 | 2 | 2 | 0 | Có |
| university.admissions | Tuyển sinh | 15 | 2 | 2 | 0 | Có |
| university.student-life | Đời sống sinh viên | 16 | 2 | 2 | 3 | Có |
| university.laboratories | Phòng thí nghiệm | 15 | 2 | 2 | 0 | Có |
| university.research-methods | Phương pháp nghiên cứu | 15 | 2 | 2 | 0 | Có |
| university.academic-integrity | Trung thực học thuật | 15 | 2 | 2 | 0 | Có |
| careers.job-hunting | Tìm việc | 15 | 2 | 2 | 0 | Có |
| careers.cvs-and-applications | CV và thư ứng tuyển | 15 | 2 | 2 | 0 | Có |
| careers.interviews | Phỏng vấn | 15 | 2 | 2 | 1 | Có |
| careers.starting-a-new-job | Hội nhập công việc mới | 16 | 2 | 2 | 3 | Có |
| careers.career-development | Phát triển nghề nghiệp | 15 | 2 | 2 | 0 | Có |
| workplace.business-email | Email công việc | 15 | 2 | 2 | 0 | Có |
| workplace.meetings-and-schedules | Lịch họp | 16 | 2 | 2 | 3 | Có |
| workplace.remote-work | Làm việc từ xa | 15 | 2 | 2 | 1 | Có |
| workplace.teamwork | Làm việc nhóm | 15 | 2 | 2 | 0 | Có |
| workplace.management-and-feedback | Quản lý và phản hồi | 15 | 2 | 2 | 0 | Có |
| business.business-models | Mô hình kinh doanh | 15 | 2 | 2 | 0 | Có |
| business.market-research | Nghiên cứu thị trường | 15 | 2 | 2 | 0 | Có |
| business.starting-a-business | Khởi sự doanh nghiệp | 15 | 2 | 2 | 0 | Có |
| business.business-partnerships | Hợp tác kinh doanh | 15 | 2 | 2 | 0 | Có |
| business.growth-strategies | Chiến lược tăng trưởng | 15 | 2 | 2 | 2 | Có |
| marketing.brands | Thương hiệu | 16 | 2 | 2 | 2 | Có |
| marketing.advertising | Quảng cáo | 15 | 2 | 2 | 0 | Có |
| marketing.media-campaigns | Chiến dịch truyền thông | 15 | 2 | 2 | 1 | Có |
| marketing.sales-advice | Tư vấn bán hàng | 15 | 2 | 2 | 0 | Có |
| marketing.business-negotiation | Đàm phán thương mại | 15 | 2 | 2 | 0 | Có |
| finance.bank-accounts | Tài khoản ngân hàng | 15 | 2 | 2 | 3 | Có |
| finance.saving-and-interest | Tiết kiệm và lãi suất | 15 | 2 | 2 | 0 | Có |
| finance.loans-and-credit | Vay và tín dụng | 15 | 2 | 2 | 0 | Có |
| finance.investment-basics | Kiến thức đầu tư cơ bản | 15 | 2 | 2 | 0 | Có |
| finance.digital-payments | Thanh toán số | 15 | 2 | 2 | 0 | Có |
| economics.supply-and-demand | Cung cầu | 15 | 2 | 2 | 0 | Có |
| economics.inflation | Lạm phát | 16 | 2 | 2 | 2 | Có |
| economics.economic-indicators | Chỉ số kinh tế | 15 | 2 | 2 | 0 | Có |
| economics.imports-and-exports | Xuất nhập khẩu | 15 | 2 | 2 | 0 | Có |
| economics.fair-trade | Thương mại công bằng | 15 | 2 | 2 | 0 | Có |
| law.rights-and-responsibilities | Quyền và nghĩa vụ | 15 | 2 | 2 | 0 | Có |
| law.basic-contracts | Hợp đồng cơ bản | 16 | 2 | 2 | 2 | Có |
| law.consumer-rights | Quyền lợi người tiêu dùng | 15 | 2 | 2 | 0 | Có |
| law.public-services | Dịch vụ công | 15 | 2 | 2 | 0 | Có |
| law.privacy | Quyền riêng tư | 15 | 2 | 2 | 0 | Có |
| health.the-body-and-symptoms | Cơ thể và triệu chứng | 15 | 2 | 2 | 1 | Có |
| health.medical-appointments | Đặt lịch khám | 15 | 2 | 2 | 0 | Có |
| health.health-and-wellbeing | Chăm sóc sức khỏe | 15 | 2 | 2 | 0 | Có |
| health.disease-prevention | Phòng bệnh | 15 | 2 | 2 | 0 | Có |
| health.healthcare-systems | Hệ thống y tế | 15 | 2 | 2 | 0 | Có |
| wellbeing.emotions | Cảm xúc | 16 | 2 | 2 | 2 | Có |
| wellbeing.stress | Căng thẳng | 15 | 2 | 2 | 0 | Có |
| wellbeing.motivation | Động lực | 15 | 2 | 2 | 0 | Có |
| wellbeing.mental-wellbeing-habits | Thói quen chăm sóc tinh thần | 15 | 2 | 2 | 0 | Có |
| wellbeing.finding-support | Tìm kiếm hỗ trợ | 15 | 2 | 2 | 0 | Có |
| sports.sports | Các môn thể thao | 16 | 2 | 2 | 2 | Có |
| sports.exercise-and-training | Tập luyện | 15 | 2 | 2 | 1 | Có |
| sports.competitions | Thi đấu | 15 | 2 | 2 | 0 | Có |
| sports.exercise-safety | An toàn khi vận động | 15 | 2 | 2 | 0 | Có |
| sports.physical-recovery | Phục hồi thể lực | 15 | 2 | 2 | 0 | Có |
| technology.digital-devices | Thiết bị số | 15 | 2 | 2 | 2 | Có |
| technology.software-development | Phát triển phần mềm | 15 | 2 | 2 | 0 | Có |
| technology.data | Dữ liệu | 15 | 2 | 2 | 0 | Có |
| technology.ai-in-everyday-life | AI trong đời sống | 15 | 2 | 2 | 0 | Có |
| technology.digital-safety | An toàn số | 15 | 2 | 2 | 0 | Có |
| media.news | Tin tức | 15 | 2 | 2 | 0 | Có |
| media.fact-checking | Kiểm chứng thông tin | 16 | 2 | 2 | 2 | Có |
| media.social-media | Mạng xã hội | 15 | 2 | 2 | 0 | Có |
| media.content-creation | Sáng tạo nội dung | 15 | 2 | 2 | 0 | Có |
| media.online-etiquette | Ứng xử trực tuyến | 15 | 2 | 2 | 0 | Có |
| science.everyday-physics | Vật lý đời sống | 15 | 2 | 2 | 0 | Có |
| science.basic-chemistry | Hóa học cơ bản | 15 | 2 | 2 | 0 | Có |
| science.biology | Sinh học | 15 | 2 | 2 | 0 | Có |
| science.earth-science | Khoa học Trái Đất | 15 | 2 | 2 | 0 | Có |
| science.scientific-thinking | Tư duy khoa học | 15 | 2 | 2 | 0 | Có |
| environment.pollution | Ô nhiễm | 15 | 2 | 2 | 1 | Có |
| environment.biodiversity | Đa dạng sinh học | 15 | 2 | 2 | 0 | Có |
| environment.climate-change | Biến đổi khí hậu | 15 | 2 | 2 | 0 | Có |
| environment.resource-management | Quản lý tài nguyên | 15 | 2 | 2 | 0 | Có |
| environment.recycling | Tái chế | 15 | 2 | 2 | 0 | Có |
| energy.renewable-energy | Năng lượng tái tạo | 16 | 2 | 2 | 2 | Có |
| energy.electricity-use | Sử dụng điện | 15 | 2 | 2 | 0 | Có |
| energy.energy-efficiency | Hiệu quả năng lượng | 15 | 2 | 2 | 0 | Có |
| energy.green-buildings | Công trình xanh | 15 | 2 | 2 | 0 | Có |
| energy.circular-economy | Kinh tế tuần hoàn | 15 | 2 | 2 | 0 | Có |
| agriculture.crop-farming | Trồng trọt | 16 | 2 | 2 | 2 | Có |
| agriculture.livestock | Chăn nuôi | 15 | 2 | 2 | 0 | Có |
| agriculture.aquaculture | Nuôi trồng thủy sản | 15 | 2 | 2 | 0 | Có |
| agriculture.agricultural-technology | Công nghệ nông nghiệp | 15 | 2 | 2 | 0 | Có |
| agriculture.rural-development | Phát triển nông thôn | 15 | 2 | 2 | 0 | Có |
| engineering.manufacturing | Sản xuất | 15 | 2 | 2 | 1 | Có |
| engineering.automation | Tự động hóa | 15 | 2 | 2 | 0 | Có |
| engineering.equipment-maintenance | Bảo trì thiết bị | 15 | 2 | 2 | 0 | Có |
| engineering.quality-management | Quản lý chất lượng | 15 | 2 | 2 | 0 | Có |
| engineering.workplace-safety | An toàn lao động | 15 | 2 | 2 | 0 | Có |
| architecture.building-design | Thiết kế công trình | 15 | 2 | 2 | 1 | Có |
| architecture.construction-materials | Vật liệu xây dựng | 15 | 2 | 2 | 0 | Có |
| architecture.project-management | Quản lý dự án | 15 | 2 | 2 | 0 | Có |
| architecture.repairs-and-renovation | Sửa chữa và cải tạo | 15 | 2 | 2 | 0 | Có |
| architecture.architectural-conservation | Bảo tồn kiến trúc | 15 | 2 | 2 | 0 | Có |
| arts.music | Âm nhạc | 16 | 2 | 2 | 2 | Có |
| arts.cinema | Điện ảnh | 15 | 2 | 2 | 0 | Có |
| arts.visual-arts | Mỹ thuật | 15 | 2 | 2 | 1 | Có |
| arts.performing-arts | Nghệ thuật biểu diễn | 15 | 2 | 2 | 0 | Có |
| arts.games-and-digital-entertainment | Trò chơi và giải trí số | 15 | 2 | 2 | 0 | Có |
| heritage.historical-events | Sự kiện lịch sử | 15 | 2 | 2 | 0 | Có |
| heritage.museums | Bảo tàng | 15 | 2 | 2 | 1 | Có |
| heritage.archaeology | Khảo cổ | 15 | 2 | 2 | 0 | Có |
| heritage.local-traditions | Truyền thống địa phương | 15 | 2 | 2 | 0 | Có |
| heritage.heritage-conservation | Bảo tồn di sản | 16 | 2 | 2 | 2 | Có |
| community.population | Dân số | 15 | 2 | 2 | 0 | Có |
| community.multicultural-societies | Đa văn hóa | 15 | 2 | 2 | 0 | Có |
| community.volunteering | Hoạt động tình nguyện | 16 | 2 | 2 | 3 | Có |
| community.equal-opportunities | Bình đẳng cơ hội | 15 | 2 | 2 | 0 | Có |
| community.community-development | Phát triển cộng đồng | 15 | 2 | 2 | 0 | Có |
| space.astronomy | Thiên văn | 15 | 2 | 2 | 0 | Có |
| space.space-exploration | Khám phá không gian | 16 | 2 | 2 | 2 | Có |
| space.satellites | Vệ tinh | 15 | 2 | 2 | 0 | Có |
| space.future-technology | Công nghệ tương lai | 15 | 2 | 2 | 0 | Có |
| space.ethics-of-innovation | Đạo đức đổi mới | 15 | 2 | 2 | 0 | Có |
| communication.intercultural-communication | Giao tiếp liên văn hóa | 15 | 2 | 2 | 0 | Có |
| communication.politeness | Phép lịch sự | 16 | 2 | 2 | 2 | Có |
| communication.presentations | Thuyết trình | 15 | 2 | 2 | 0 | Có |
| communication.academic-discussion | Thảo luận học thuật | 15 | 2 | 2 | 0 | Có |
| communication.international-cooperation | Hợp tác quốc tế | 15 | 2 | 2 | 0 | Có |
