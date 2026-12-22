// DESIGN DRAFT (vocab hub, waiting for L): 120 words in 3 groups, the first 20 of each are the lesson's.
export type VocabWord = { en: string; pos: string; th: string; inLesson: boolean };
export const VOCAB_GROUPS: { id: string; title: string; words: VocabWord[] }[] = [
 {
  "id": "school",
  "title": "ในโรงเรียน",
  "words": [
   {
    "en": "curriculum",
    "pos": "n.",
    "th": "หลักสูตร",
    "inLesson": true
   },
   {
    "en": "assessment",
    "pos": "n.",
    "th": "การประเมิน",
    "inLesson": true
   },
   {
    "en": "principal",
    "pos": "n.",
    "th": "ผู้อำนวยการ",
    "inLesson": true
   },
   {
    "en": "attendance",
    "pos": "n.",
    "th": "การมาเรียน",
    "inLesson": true
   },
   {
    "en": "syllabus",
    "pos": "n.",
    "th": "เค้าโครงรายวิชา",
    "inLesson": true
   },
   {
    "en": "semester",
    "pos": "n.",
    "th": "ภาคเรียน",
    "inLesson": true
   },
   {
    "en": "timetable",
    "pos": "n.",
    "th": "ตารางเรียน",
    "inLesson": true
   },
   {
    "en": "assignment",
    "pos": "n.",
    "th": "งานที่มอบหมาย",
    "inLesson": true
   },
   {
    "en": "lesson plan",
    "pos": "n.",
    "th": "แผนการสอน",
    "inLesson": true
   },
   {
    "en": "textbook",
    "pos": "n.",
    "th": "หนังสือเรียน",
    "inLesson": true
   },
   {
    "en": "worksheet",
    "pos": "n.",
    "th": "ใบงาน",
    "inLesson": true
   },
   {
    "en": "quiz",
    "pos": "n.",
    "th": "แบบทดสอบย่อย",
    "inLesson": true
   },
   {
    "en": "examination",
    "pos": "n.",
    "th": "การสอบ",
    "inLesson": true
   },
   {
    "en": "certificate",
    "pos": "n.",
    "th": "ประกาศนียบัตร",
    "inLesson": true
   },
   {
    "en": "scholarship",
    "pos": "n.",
    "th": "ทุนการศึกษา",
    "inLesson": true
   },
   {
    "en": "graduate",
    "pos": "v.",
    "th": "สำเร็จการศึกษา",
    "inLesson": true
   },
   {
    "en": "enroll",
    "pos": "v.",
    "th": "ลงทะเบียนเรียน",
    "inLesson": true
   },
   {
    "en": "laboratory",
    "pos": "n.",
    "th": "ห้องปฏิบัติการ",
    "inLesson": true
   },
   {
    "en": "learner",
    "pos": "n.",
    "th": "ผู้เรียน",
    "inLesson": true
   },
   {
    "en": "guardian",
    "pos": "n.",
    "th": "ผู้ปกครอง",
    "inLesson": true
   },
   {
    "en": "classroom",
    "pos": "n.",
    "th": "ห้องเรียน",
    "inLesson": false
   },
   {
    "en": "homework",
    "pos": "n.",
    "th": "การบ้าน",
    "inLesson": false
   },
   {
    "en": "report card",
    "pos": "n.",
    "th": "สมุดรายงานผลการเรียน",
    "inLesson": false
   },
   {
    "en": "library",
    "pos": "n.",
    "th": "ห้องสมุด",
    "inLesson": false
   },
   {
    "en": "cafeteria",
    "pos": "n.",
    "th": "โรงอาหาร",
    "inLesson": false
   },
   {
    "en": "uniform",
    "pos": "n.",
    "th": "เครื่องแบบ",
    "inLesson": false
   },
   {
    "en": "lecture",
    "pos": "n.",
    "th": "การบรรยาย",
    "inLesson": false
   },
   {
    "en": "discussion",
    "pos": "n.",
    "th": "การอภิปราย",
    "inLesson": false
   },
   {
    "en": "project",
    "pos": "n.",
    "th": "โครงงาน",
    "inLesson": false
   },
   {
    "en": "field trip",
    "pos": "n.",
    "th": "การทัศนศึกษา",
    "inLesson": false
   },
   {
    "en": "counselor",
    "pos": "n.",
    "th": "ครูแนะแนว",
    "inLesson": false
   },
   {
    "en": "tutor",
    "pos": "n.",
    "th": "ครูสอนพิเศษ",
    "inLesson": false
   },
   {
    "en": "classmate",
    "pos": "n.",
    "th": "เพื่อนร่วมชั้น",
    "inLesson": false
   },
   {
    "en": "degree",
    "pos": "n.",
    "th": "ปริญญา",
    "inLesson": false
   },
   {
    "en": "objective",
    "pos": "n.",
    "th": "จุดประสงค์",
    "inLesson": true
   },
   {
    "en": "feedback",
    "pos": "n.",
    "th": "คำติชม ข้อมูลย้อนกลับ",
    "inLesson": false
   },
   {
    "en": "rubric",
    "pos": "n.",
    "th": "เกณฑ์การให้คะแนน",
    "inLesson": false
   },
   {
    "en": "kindergarten",
    "pos": "n.",
    "th": "โรงเรียนอนุบาล",
    "inLesson": false
   },
   {
    "en": "activity",
    "pos": "n.",
    "th": "กิจกรรม",
    "inLesson": false
   },
   {
    "en": "absent",
    "pos": "adj.",
    "th": "ขาดเรียน",
    "inLesson": true
   }
  ]
 },
 {
  "id": "traits",
  "title": "ลักษณะครู",
  "words": [
   {
    "en": "punctual",
    "pos": "adj.",
    "th": "ตรงต่อเวลา",
    "inLesson": true
   },
   {
    "en": "patient",
    "pos": "adj.",
    "th": "อดทน",
    "inLesson": true
   },
   {
    "en": "responsible",
    "pos": "adj.",
    "th": "รับผิดชอบ",
    "inLesson": true
   },
   {
    "en": "fair",
    "pos": "adj.",
    "th": "ยุติธรรม",
    "inLesson": true
   },
   {
    "en": "honest",
    "pos": "adj.",
    "th": "ซื่อสัตย์",
    "inLesson": true
   },
   {
    "en": "kind",
    "pos": "adj.",
    "th": "ใจดี",
    "inLesson": true
   },
   {
    "en": "friendly",
    "pos": "adj.",
    "th": "เป็นมิตร",
    "inLesson": true
   },
   {
    "en": "helpful",
    "pos": "adj.",
    "th": "ชอบช่วยเหลือ",
    "inLesson": true
   },
   {
    "en": "generous",
    "pos": "adj.",
    "th": "มีน้ำใจ",
    "inLesson": true
   },
   {
    "en": "diligent",
    "pos": "adj.",
    "th": "ขยัน",
    "inLesson": true
   },
   {
    "en": "creative",
    "pos": "adj.",
    "th": "มีความคิดสร้างสรรค์",
    "inLesson": true
   },
   {
    "en": "enthusiastic",
    "pos": "adj.",
    "th": "กระตือรือร้น",
    "inLesson": true
   },
   {
    "en": "flexible",
    "pos": "adj.",
    "th": "ยืดหยุ่น",
    "inLesson": true
   },
   {
    "en": "reliable",
    "pos": "adj.",
    "th": "ไว้ใจได้",
    "inLesson": true
   },
   {
    "en": "polite",
    "pos": "adj.",
    "th": "สุภาพ",
    "inLesson": true
   },
   {
    "en": "cheerful",
    "pos": "adj.",
    "th": "ร่าเริง",
    "inLesson": true
   },
   {
    "en": "humble",
    "pos": "adj.",
    "th": "ถ่อมตน",
    "inLesson": true
   },
   {
    "en": "disciplined",
    "pos": "adj.",
    "th": "มีวินัย",
    "inLesson": true
   },
   {
    "en": "dedicated",
    "pos": "adj.",
    "th": "ทุ่มเท",
    "inLesson": true
   },
   {
    "en": "sincere",
    "pos": "adj.",
    "th": "จริงใจ",
    "inLesson": true
   },
   {
    "en": "careful",
    "pos": "adj.",
    "th": "รอบคอบ ระมัดระวัง",
    "inLesson": false
   },
   {
    "en": "calm",
    "pos": "adj.",
    "th": "สงบ ใจเย็น",
    "inLesson": false
   },
   {
    "en": "confident",
    "pos": "adj.",
    "th": "มั่นใจ",
    "inLesson": false
   },
   {
    "en": "considerate",
    "pos": "adj.",
    "th": "นึกถึงใจผู้อื่น",
    "inLesson": false
   },
   {
    "en": "open-minded",
    "pos": "adj.",
    "th": "ใจกว้าง รับฟัง",
    "inLesson": false
   },
   {
    "en": "organized",
    "pos": "adj.",
    "th": "เป็นระเบียบ",
    "inLesson": false
   },
   {
    "en": "supportive",
    "pos": "adj.",
    "th": "คอยสนับสนุน",
    "inLesson": false
   },
   {
    "en": "caring",
    "pos": "adj.",
    "th": "เอาใจใส่",
    "inLesson": false
   },
   {
    "en": "tolerant",
    "pos": "adj.",
    "th": "อดกลั้น ยอมรับความต่าง",
    "inLesson": false
   },
   {
    "en": "energetic",
    "pos": "adj.",
    "th": "กระฉับกระเฉง",
    "inLesson": false
   },
   {
    "en": "gentle",
    "pos": "adj.",
    "th": "อ่อนโยน",
    "inLesson": false
   },
   {
    "en": "thoughtful",
    "pos": "adj.",
    "th": "มีน้ำใจ คิดถึงผู้อื่น",
    "inLesson": false
   },
   {
    "en": "mature",
    "pos": "adj.",
    "th": "เป็นผู้ใหญ่",
    "inLesson": false
   },
   {
    "en": "wise",
    "pos": "adj.",
    "th": "มีปัญญา รอบรู้",
    "inLesson": false
   },
   {
    "en": "brave",
    "pos": "adj.",
    "th": "กล้าหาญ",
    "inLesson": false
   },
   {
    "en": "positive",
    "pos": "adj.",
    "th": "คิดบวก",
    "inLesson": false
   },
   {
    "en": "attentive",
    "pos": "adj.",
    "th": "ตั้งใจ ใส่ใจ",
    "inLesson": false
   },
   {
    "en": "respectful",
    "pos": "adj.",
    "th": "ให้เกียรติผู้อื่น",
    "inLesson": false
   },
   {
    "en": "ethical",
    "pos": "adj.",
    "th": "มีจริยธรรม",
    "inLesson": false
   },
   {
    "en": "committed",
    "pos": "adj.",
    "th": "มุ่งมั่น",
    "inLesson": false
   }
  ]
 },
 {
  "id": "gov",
  "title": "งานราชการ",
  "words": [
   {
    "en": "implement",
    "pos": "v.",
    "th": "นำไปใช้",
    "inLesson": true
   },
   {
    "en": "policy",
    "pos": "n.",
    "th": "นโยบาย",
    "inLesson": true
   },
   {
    "en": "regulation",
    "pos": "n.",
    "th": "ระเบียบ",
    "inLesson": true
   },
   {
    "en": "announce",
    "pos": "v.",
    "th": "ประกาศ",
    "inLesson": true
   },
   {
    "en": "government",
    "pos": "n.",
    "th": "รัฐบาล",
    "inLesson": true
   },
   {
    "en": "ministry",
    "pos": "n.",
    "th": "กระทรวง",
    "inLesson": true
   },
   {
    "en": "civil servant",
    "pos": "n.",
    "th": "ข้าราชการ",
    "inLesson": true
   },
   {
    "en": "department",
    "pos": "n.",
    "th": "กรม ฝ่าย",
    "inLesson": true
   },
   {
    "en": "committee",
    "pos": "n.",
    "th": "คณะกรรมการ",
    "inLesson": true
   },
   {
    "en": "agenda",
    "pos": "n.",
    "th": "วาระการประชุม",
    "inLesson": true
   },
   {
    "en": "document",
    "pos": "n.",
    "th": "เอกสาร",
    "inLesson": true
   },
   {
    "en": "approve",
    "pos": "v.",
    "th": "อนุมัติ",
    "inLesson": true
   },
   {
    "en": "appoint",
    "pos": "v.",
    "th": "แต่งตั้ง",
    "inLesson": true
   },
   {
    "en": "promote",
    "pos": "v.",
    "th": "เลื่อนตำแหน่ง",
    "inLesson": true
   },
   {
    "en": "applicant",
    "pos": "n.",
    "th": "ผู้สมัคร",
    "inLesson": true
   },
   {
    "en": "qualification",
    "pos": "n.",
    "th": "คุณสมบัติ",
    "inLesson": true
   },
   {
    "en": "salary",
    "pos": "n.",
    "th": "เงินเดือน",
    "inLesson": true
   },
   {
    "en": "procedure",
    "pos": "n.",
    "th": "ขั้นตอน",
    "inLesson": true
   },
   {
    "en": "authority",
    "pos": "n.",
    "th": "อำนาจหน้าที่",
    "inLesson": true
   },
   {
    "en": "citizen",
    "pos": "n.",
    "th": "พลเมือง",
    "inLesson": true
   },
   {
    "en": "budget",
    "pos": "n.",
    "th": "งบประมาณ",
    "inLesson": true
   },
   {
    "en": "official",
    "pos": "n.",
    "th": "เจ้าหน้าที่",
    "inLesson": false
   },
   {
    "en": "public service",
    "pos": "n.",
    "th": "บริการสาธารณะ",
    "inLesson": false
   },
   {
    "en": "meeting",
    "pos": "n.",
    "th": "การประชุม",
    "inLesson": false
   },
   {
    "en": "minutes",
    "pos": "n.",
    "th": "บันทึกการประชุม",
    "inLesson": false
   },
   {
    "en": "report",
    "pos": "n.",
    "th": "รายงาน",
    "inLesson": false
   },
   {
    "en": "request",
    "pos": "n.",
    "th": "คำร้อง คำขอ",
    "inLesson": false
   },
   {
    "en": "permit",
    "pos": "n.",
    "th": "ใบอนุญาต",
    "inLesson": false
   },
   {
    "en": "contract",
    "pos": "n.",
    "th": "สัญญา",
    "inLesson": false
   },
   {
    "en": "law",
    "pos": "n.",
    "th": "กฎหมาย",
    "inLesson": false
   },
   {
    "en": "decree",
    "pos": "n.",
    "th": "พระราชกฤษฎีกา",
    "inLesson": false
   },
   {
    "en": "discipline",
    "pos": "n.",
    "th": "วินัย",
    "inLesson": false
   },
   {
    "en": "penalty",
    "pos": "n.",
    "th": "โทษ บทลงโทษ",
    "inLesson": false
   },
   {
    "en": "appeal",
    "pos": "v.",
    "th": "อุทธรณ์",
    "inLesson": false
   },
   {
    "en": "transparency",
    "pos": "n.",
    "th": "ความโปร่งใส",
    "inLesson": false
   },
   {
    "en": "accountability",
    "pos": "n.",
    "th": "ความรับผิดชอบต่อผลงาน",
    "inLesson": false
   },
   {
    "en": "efficiency",
    "pos": "n.",
    "th": "ประสิทธิภาพ",
    "inLesson": false
   },
   {
    "en": "inspect",
    "pos": "v.",
    "th": "ตรวจสอบ",
    "inLesson": false
   },
   {
    "en": "resign",
    "pos": "v.",
    "th": "ลาออก",
    "inLesson": false
   },
   {
    "en": "pension",
    "pos": "n.",
    "th": "เงินบำนาญ",
    "inLesson": false
   }
  ]
 }
];
