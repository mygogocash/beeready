// DESIGN DRAFT (vocab hub, waiting for L): 120 words in 3 groups, the first 20 of each are the lesson's.
export type VocabWord = { en: string; pos: string; th: string; inLesson: boolean; ex: string; exTh: string };
export const VOCAB_GROUPS: { id: string; title: string; words: VocabWord[] }[] = [
 {
  "id": "school",
  "title": "ในโรงเรียน",
  "words": [
   {
    "en": "curriculum",
    "pos": "n.",
    "th": "หลักสูตร",
    "inLesson": true,
    "ex": "The school updates its curriculum every five years.",
    "exTh": "โรงเรียนปรับหลักสูตรทุก 5 ปี"
   },
   {
    "en": "assessment",
    "pos": "n.",
    "th": "การประเมิน",
    "inLesson": true,
    "ex": "The teacher uses an assessment to check what students have learned.",
    "exTh": "ครูใช้การประเมินเพื่อดูว่านักเรียนเรียนรู้อะไรแล้ว"
   },
   {
    "en": "principal",
    "pos": "n.",
    "th": "ผู้อำนวยการ",
    "inLesson": true,
    "ex": "The principal opens the school meeting every Monday.",
    "exTh": "ผู้อำนวยการเปิดการประชุมโรงเรียนทุกวันจันทร์"
   },
   {
    "en": "attendance",
    "pos": "n.",
    "th": "การมาเรียน",
    "inLesson": true,
    "ex": "Good attendance helps students keep up with lessons.",
    "exTh": "การมาเรียนสม่ำเสมอช่วยให้นักเรียนเรียนทันเพื่อน"
   },
   {
    "en": "syllabus",
    "pos": "n.",
    "th": "เค้าโครงรายวิชา",
    "inLesson": true,
    "ex": "The syllabus shows the topics for each week.",
    "exTh": "เค้าโครงรายวิชาบอกหัวข้อที่เรียนในแต่ละสัปดาห์"
   },
   {
    "en": "semester",
    "pos": "n.",
    "th": "ภาคเรียน",
    "inLesson": true,
    "ex": "The new semester starts in May.",
    "exTh": "ภาคเรียนใหม่เริ่มในเดือนพฤษภาคม"
   },
   {
    "en": "timetable",
    "pos": "n.",
    "th": "ตารางเรียน",
    "inLesson": true,
    "ex": "Check the timetable to see when English class starts.",
    "exTh": "ดูตารางเรียนว่าวิชาภาษาอังกฤษเริ่มกี่โมง"
   },
   {
    "en": "assignment",
    "pos": "n.",
    "th": "งานที่มอบหมาย",
    "inLesson": true,
    "ex": "Please hand in your assignment by Friday.",
    "exTh": "กรุณาส่งงานที่มอบหมายภายในวันศุกร์"
   },
   {
    "en": "lesson plan",
    "pos": "n.",
    "th": "แผนการสอน",
    "inLesson": true,
    "ex": "She writes a lesson plan before each class.",
    "exTh": "เธอเขียนแผนการสอนก่อนสอนทุกคาบ"
   },
   {
    "en": "textbook",
    "pos": "n.",
    "th": "หนังสือเรียน",
    "inLesson": true,
    "ex": "Open your textbook to page 20.",
    "exTh": "เปิดหนังสือเรียนหน้า 20"
   },
   {
    "en": "worksheet",
    "pos": "n.",
    "th": "ใบงาน",
    "inLesson": true,
    "ex": "The students finished the worksheet in ten minutes.",
    "exTh": "นักเรียนทำใบงานเสร็จใน 10 นาที"
   },
   {
    "en": "quiz",
    "pos": "n.",
    "th": "แบบทดสอบย่อย",
    "inLesson": true,
    "ex": "We have a short quiz at the end of the lesson.",
    "exTh": "เรามีแบบทดสอบย่อยสั้น ๆ ตอนท้ายบทเรียน"
   },
   {
    "en": "examination",
    "pos": "n.",
    "th": "การสอบ",
    "inLesson": true,
    "ex": "The final examination is next month.",
    "exTh": "การสอบปลายภาคคือเดือนหน้า"
   },
   {
    "en": "certificate",
    "pos": "n.",
    "th": "ประกาศนียบัตร",
    "inLesson": true,
    "ex": "Every student who finishes the course gets a certificate.",
    "exTh": "นักเรียนทุกคนที่เรียนจบหลักสูตรได้ประกาศนียบัตร"
   },
   {
    "en": "scholarship",
    "pos": "n.",
    "th": "ทุนการศึกษา",
    "inLesson": true,
    "ex": "He won a scholarship to study abroad.",
    "exTh": "เขาได้ทุนการศึกษาไปเรียนต่างประเทศ"
   },
   {
    "en": "graduate",
    "pos": "v.",
    "th": "สำเร็จการศึกษา",
    "inLesson": true,
    "ex": "My sister will graduate from university this year.",
    "exTh": "พี่สาวของฉันจะสำเร็จการศึกษาจากมหาวิทยาลัยปีนี้"
   },
   {
    "en": "enroll",
    "pos": "v.",
    "th": "ลงทะเบียนเรียน",
    "inLesson": true,
    "ex": "Parents can enroll their children online.",
    "exTh": "ผู้ปกครองลงทะเบียนเรียนให้ลูกทางออนไลน์ได้"
   },
   {
    "en": "laboratory",
    "pos": "n.",
    "th": "ห้องปฏิบัติการ",
    "inLesson": true,
    "ex": "The science class is in the laboratory today.",
    "exTh": "วันนี้วิชาวิทยาศาสตร์เรียนที่ห้องปฏิบัติการ"
   },
   {
    "en": "learner",
    "pos": "n.",
    "th": "ผู้เรียน",
    "inLesson": true,
    "ex": "Every learner learns at a different speed.",
    "exTh": "ผู้เรียนแต่ละคนเรียนรู้เร็วช้าไม่เท่ากัน"
   },
   {
    "en": "guardian",
    "pos": "n.",
    "th": "ผู้ปกครอง",
    "inLesson": true,
    "ex": "A guardian must sign the form.",
    "exTh": "ผู้ปกครองต้องลงชื่อในแบบฟอร์ม"
   },
   {
    "en": "classroom",
    "pos": "n.",
    "th": "ห้องเรียน",
    "inLesson": false,
    "ex": "Our classroom is on the second floor.",
    "exTh": "ห้องเรียนของเราอยู่ชั้น 2"
   },
   {
    "en": "homework",
    "pos": "n.",
    "th": "การบ้าน",
    "inLesson": false,
    "ex": "I finish my homework before dinner.",
    "exTh": "ฉันทำการบ้านเสร็จก่อนกินข้าวเย็น"
   },
   {
    "en": "report card",
    "pos": "n.",
    "th": "สมุดรายงานผลการเรียน",
    "inLesson": false,
    "ex": "Parents receive the report card at the end of the term.",
    "exTh": "ผู้ปกครองได้รับสมุดรายงานผลการเรียนตอนปลายภาค"
   },
   {
    "en": "library",
    "pos": "n.",
    "th": "ห้องสมุด",
    "inLesson": false,
    "ex": "You can borrow three books from the library.",
    "exTh": "ยืมหนังสือจากห้องสมุดได้ 3 เล่ม"
   },
   {
    "en": "cafeteria",
    "pos": "n.",
    "th": "โรงอาหาร",
    "inLesson": false,
    "ex": "We eat lunch in the cafeteria.",
    "exTh": "เรากินข้าวกลางวันที่โรงอาหาร"
   },
   {
    "en": "uniform",
    "pos": "n.",
    "th": "เครื่องแบบ",
    "inLesson": false,
    "ex": "Students wear a uniform on weekdays.",
    "exTh": "นักเรียนใส่เครื่องแบบในวันธรรมดา"
   },
   {
    "en": "lecture",
    "pos": "n.",
    "th": "การบรรยาย",
    "inLesson": false,
    "ex": "The lecture lasts one hour.",
    "exTh": "การบรรยายใช้เวลา 1 ชั่วโมง"
   },
   {
    "en": "discussion",
    "pos": "n.",
    "th": "การอภิปราย",
    "inLesson": false,
    "ex": "The class had a discussion about saving water.",
    "exTh": "ชั้นเรียนอภิปรายกันเรื่องการประหยัดน้ำ"
   },
   {
    "en": "project",
    "pos": "n.",
    "th": "โครงงาน",
    "inLesson": false,
    "ex": "Our group project is about local food.",
    "exTh": "โครงงานกลุ่มของเราเป็นเรื่องอาหารท้องถิ่น"
   },
   {
    "en": "field trip",
    "pos": "n.",
    "th": "การทัศนศึกษา",
    "inLesson": false,
    "ex": "The class went on a field trip to the museum.",
    "exTh": "ชั้นเรียนไปทัศนศึกษาที่พิพิธภัณฑ์"
   },
   {
    "en": "counselor",
    "pos": "n.",
    "th": "ครูแนะแนว",
    "inLesson": false,
    "ex": "The counselor helps students choose a university.",
    "exTh": "ครูแนะแนวช่วยนักเรียนเลือกมหาวิทยาลัย"
   },
   {
    "en": "tutor",
    "pos": "n.",
    "th": "ครูสอนพิเศษ",
    "inLesson": false,
    "ex": "He has a math tutor on Saturdays.",
    "exTh": "เขามีครูสอนพิเศษคณิตศาสตร์ทุกวันเสาร์"
   },
   {
    "en": "classmate",
    "pos": "n.",
    "th": "เพื่อนร่วมชั้น",
    "inLesson": false,
    "ex": "My classmate lent me a pen.",
    "exTh": "เพื่อนร่วมชั้นให้ฉันยืมปากกา"
   },
   {
    "en": "degree",
    "pos": "n.",
    "th": "ปริญญา",
    "inLesson": false,
    "ex": "She has a degree in education.",
    "exTh": "เธอจบปริญญาด้านการศึกษา"
   },
   {
    "en": "objective",
    "pos": "n.",
    "th": "จุดประสงค์",
    "inLesson": true,
    "ex": "The objective of this lesson is to read a short story.",
    "exTh": "จุดประสงค์ของบทเรียนนี้คืออ่านเรื่องสั้นได้"
   },
   {
    "en": "feedback",
    "pos": "n.",
    "th": "คำติชม ข้อมูลย้อนกลับ",
    "inLesson": false,
    "ex": "Good feedback tells students how to improve.",
    "exTh": "คำติชมที่ดีบอกนักเรียนว่าจะพัฒนาอย่างไร"
   },
   {
    "en": "rubric",
    "pos": "n.",
    "th": "เกณฑ์การให้คะแนน",
    "inLesson": false,
    "ex": "The rubric shows how the essay will be scored.",
    "exTh": "เกณฑ์การให้คะแนนบอกว่าเรียงความจะได้คะแนนอย่างไร"
   },
   {
    "en": "kindergarten",
    "pos": "n.",
    "th": "โรงเรียนอนุบาล",
    "inLesson": false,
    "ex": "My son goes to kindergarten near our house.",
    "exTh": "ลูกชายของฉันไปโรงเรียนอนุบาลใกล้บ้าน"
   },
   {
    "en": "activity",
    "pos": "n.",
    "th": "กิจกรรม",
    "inLesson": false,
    "ex": "Today's activity is a reading game.",
    "exTh": "กิจกรรมวันนี้คือเกมการอ่าน"
   },
   {
    "en": "absent",
    "pos": "adj.",
    "th": "ขาดเรียน",
    "inLesson": true,
    "ex": "Two students were absent because of the rain.",
    "exTh": "นักเรียน 2 คนขาดเรียนเพราะฝนตก"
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
    "inLesson": true,
    "ex": "A punctual teacher arrives before the bell rings.",
    "exTh": "ครูที่ตรงต่อเวลามาถึงก่อนออดดัง"
   },
   {
    "en": "patient",
    "pos": "adj.",
    "th": "อดทน",
    "inLesson": true,
    "ex": "Be patient when a student answers slowly.",
    "exTh": "ใจเย็นเมื่อนักเรียนตอบช้า"
   },
   {
    "en": "responsible",
    "pos": "adj.",
    "th": "รับผิดชอบ",
    "inLesson": true,
    "ex": "Each student is responsible for cleaning one desk.",
    "exTh": "นักเรียนแต่ละคนรับผิดชอบทำความสะอาดโต๊ะหนึ่งตัว"
   },
   {
    "en": "fair",
    "pos": "adj.",
    "th": "ยุติธรรม",
    "inLesson": true,
    "ex": "A good teacher is fair to every student.",
    "exTh": "ครูที่ดียุติธรรมกับนักเรียนทุกคน"
   },
   {
    "en": "honest",
    "pos": "adj.",
    "th": "ซื่อสัตย์",
    "inLesson": true,
    "ex": "Thank you for being honest about the mistake.",
    "exTh": "ขอบคุณที่ซื่อสัตย์ยอมรับความผิดพลาด"
   },
   {
    "en": "kind",
    "pos": "adj.",
    "th": "ใจดี",
    "inLesson": true,
    "ex": "It was kind of you to help the new student.",
    "exTh": "คุณใจดีมากที่ช่วยนักเรียนใหม่"
   },
   {
    "en": "friendly",
    "pos": "adj.",
    "th": "เป็นมิตร",
    "inLesson": true,
    "ex": "The new teacher is friendly and easy to talk to.",
    "exTh": "ครูใหม่เป็นมิตรและคุยด้วยง่าย"
   },
   {
    "en": "helpful",
    "pos": "adj.",
    "th": "ชอบช่วยเหลือ",
    "inLesson": true,
    "ex": "The helpful student shows new friends around the school.",
    "exTh": "นักเรียนที่ชอบช่วยเหลือพาเพื่อนใหม่เดินดูโรงเรียน"
   },
   {
    "en": "generous",
    "pos": "adj.",
    "th": "มีน้ำใจ",
    "inLesson": true,
    "ex": "She is generous with her time after class.",
    "exTh": "เธอมีน้ำใจให้เวลาหลังเลิกเรียน"
   },
   {
    "en": "diligent",
    "pos": "adj.",
    "th": "ขยัน",
    "inLesson": true,
    "ex": "A diligent student reviews every day.",
    "exTh": "นักเรียนที่ขยันทบทวนทุกวัน"
   },
   {
    "en": "creative",
    "pos": "adj.",
    "th": "มีความคิดสร้างสรรค์",
    "inLesson": true,
    "ex": "He has creative ideas for teaching science.",
    "exTh": "เขามีความคิดสร้างสรรค์ในการสอนวิทยาศาสตร์"
   },
   {
    "en": "enthusiastic",
    "pos": "adj.",
    "th": "กระตือรือร้น",
    "inLesson": true,
    "ex": "The children are enthusiastic about sports day.",
    "exTh": "เด็ก ๆ กระตือรือร้นเรื่องวันกีฬาสี"
   },
   {
    "en": "flexible",
    "pos": "adj.",
    "th": "ยืดหยุ่น",
    "inLesson": true,
    "ex": "Teachers need to be flexible when plans change.",
    "exTh": "ครูต้องยืดหยุ่นเมื่อแผนเปลี่ยน"
   },
   {
    "en": "reliable",
    "pos": "adj.",
    "th": "ไว้ใจได้",
    "inLesson": true,
    "ex": "She is reliable, so the principal trusts her.",
    "exTh": "เธอไว้ใจได้ ผู้อำนวยการจึงเชื่อใจเธอ"
   },
   {
    "en": "polite",
    "pos": "adj.",
    "th": "สุภาพ",
    "inLesson": true,
    "ex": "Please be polite to visitors.",
    "exTh": "กรุณาสุภาพกับผู้มาเยือน"
   },
   {
    "en": "cheerful",
    "pos": "adj.",
    "th": "ร่าเริง",
    "inLesson": true,
    "ex": "Her cheerful voice makes the class happy.",
    "exTh": "เสียงร่าเริงของเธอทำให้ชั้นเรียนมีความสุข"
   },
   {
    "en": "humble",
    "pos": "adj.",
    "th": "ถ่อมตน",
    "inLesson": true,
    "ex": "He stays humble even after winning the award.",
    "exTh": "เขายังถ่อมตนแม้จะได้รางวัล"
   },
   {
    "en": "disciplined",
    "pos": "adj.",
    "th": "มีวินัย",
    "inLesson": true,
    "ex": "Disciplined students follow the class rules.",
    "exTh": "นักเรียนที่มีวินัยทำตามกฎของห้อง"
   },
   {
    "en": "dedicated",
    "pos": "adj.",
    "th": "ทุ่มเท",
    "inLesson": true,
    "ex": "She is a dedicated teacher who never gives up.",
    "exTh": "เธอเป็นครูที่ทุ่มเทและไม่ยอมแพ้"
   },
   {
    "en": "sincere",
    "pos": "adj.",
    "th": "จริงใจ",
    "inLesson": true,
    "ex": "He gave a sincere apology.",
    "exTh": "เขาขอโทษอย่างจริงใจ"
   },
   {
    "en": "careful",
    "pos": "adj.",
    "th": "รอบคอบ ระมัดระวัง",
    "inLesson": false,
    "ex": "Be careful when you check the answers.",
    "exTh": "ระมัดระวังตอนตรวจคำตอบ"
   },
   {
    "en": "calm",
    "pos": "adj.",
    "th": "สงบ ใจเย็น",
    "inLesson": false,
    "ex": "Stay calm during the exam.",
    "exTh": "ใจเย็นไว้ระหว่างสอบ"
   },
   {
    "en": "confident",
    "pos": "adj.",
    "th": "มั่นใจ",
    "inLesson": false,
    "ex": "Practice makes students more confident.",
    "exTh": "การฝึกทำให้นักเรียนมั่นใจขึ้น"
   },
   {
    "en": "considerate",
    "pos": "adj.",
    "th": "นึกถึงใจผู้อื่น",
    "inLesson": false,
    "ex": "Be considerate and speak quietly in the library.",
    "exTh": "นึกถึงคนอื่นและพูดเบา ๆ ในห้องสมุด"
   },
   {
    "en": "open-minded",
    "pos": "adj.",
    "th": "ใจกว้าง รับฟัง",
    "inLesson": false,
    "ex": "An open-minded teacher listens to new ideas.",
    "exTh": "ครูที่ใจกว้างรับฟังความคิดใหม่"
   },
   {
    "en": "organized",
    "pos": "adj.",
    "th": "เป็นระเบียบ",
    "inLesson": false,
    "ex": "Her desk is always neat and organized.",
    "exTh": "โต๊ะของเธอเรียบร้อยและเป็นระเบียบเสมอ"
   },
   {
    "en": "supportive",
    "pos": "adj.",
    "th": "คอยสนับสนุน",
    "inLesson": false,
    "ex": "Supportive parents help children learn better.",
    "exTh": "ผู้ปกครองที่คอยสนับสนุนช่วยให้เด็กเรียนได้ดีขึ้น"
   },
   {
    "en": "caring",
    "pos": "adj.",
    "th": "เอาใจใส่",
    "inLesson": false,
    "ex": "A caring teacher notices when a student is sad.",
    "exTh": "ครูที่เอาใจใส่สังเกตได้เมื่อนักเรียนเศร้า"
   },
   {
    "en": "tolerant",
    "pos": "adj.",
    "th": "อดกลั้น ยอมรับความต่าง",
    "inLesson": false,
    "ex": "We should be tolerant of different opinions.",
    "exTh": "เราควรยอมรับความคิดเห็นที่ต่างกัน"
   },
   {
    "en": "energetic",
    "pos": "adj.",
    "th": "กระฉับกระเฉง",
    "inLesson": false,
    "ex": "The energetic children ran around the field.",
    "exTh": "เด็ก ๆ ที่กระฉับกระเฉงวิ่งรอบสนาม"
   },
   {
    "en": "gentle",
    "pos": "adj.",
    "th": "อ่อนโยน",
    "inLesson": false,
    "ex": "Speak in a gentle voice to young children.",
    "exTh": "พูดกับเด็กเล็กด้วยน้ำเสียงอ่อนโยน"
   },
   {
    "en": "thoughtful",
    "pos": "adj.",
    "th": "มีน้ำใจ คิดถึงผู้อื่น",
    "inLesson": false,
    "ex": "It was thoughtful of you to bring extra pencils.",
    "exTh": "คุณมีน้ำใจมากที่นำดินสอมาเผื่อ"
   },
   {
    "en": "mature",
    "pos": "adj.",
    "th": "เป็นผู้ใหญ่",
    "inLesson": false,
    "ex": "He is mature for his age.",
    "exTh": "เขาเป็นผู้ใหญ่เกินวัย"
   },
   {
    "en": "wise",
    "pos": "adj.",
    "th": "มีปัญญา รอบรู้",
    "inLesson": false,
    "ex": "My grandmother gives wise advice.",
    "exTh": "คุณยายของฉันให้คำแนะนำที่ชาญฉลาด"
   },
   {
    "en": "brave",
    "pos": "adj.",
    "th": "กล้าหาญ",
    "inLesson": false,
    "ex": "It was brave of her to speak in front of the school.",
    "exTh": "เธอกล้าหาญมากที่พูดต่อหน้าทั้งโรงเรียน"
   },
   {
    "en": "positive",
    "pos": "adj.",
    "th": "คิดบวก",
    "inLesson": false,
    "ex": "Positive words help students try again.",
    "exTh": "คำพูดเชิงบวกช่วยให้นักเรียนลองใหม่"
   },
   {
    "en": "attentive",
    "pos": "adj.",
    "th": "ตั้งใจ ใส่ใจ",
    "inLesson": false,
    "ex": "The students were attentive during the story.",
    "exTh": "นักเรียนตั้งใจฟังตลอดการเล่าเรื่อง"
   },
   {
    "en": "respectful",
    "pos": "adj.",
    "th": "ให้เกียรติผู้อื่น",
    "inLesson": false,
    "ex": "Be respectful to people of all ages.",
    "exTh": "ให้เกียรติคนทุกวัย"
   },
   {
    "en": "ethical",
    "pos": "adj.",
    "th": "มีจริยธรรม",
    "inLesson": false,
    "ex": "Teachers must make ethical decisions.",
    "exTh": "ครูต้องตัดสินใจอย่างมีจริยธรรม"
   },
   {
    "en": "committed",
    "pos": "adj.",
    "th": "มุ่งมั่น",
    "inLesson": false,
    "ex": "She is committed to helping every child read.",
    "exTh": "เธอมุ่งมั่นช่วยให้เด็กทุกคนอ่านออก"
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
    "inLesson": true,
    "ex": "The school will implement the new policy next term.",
    "exTh": "โรงเรียนจะนำนโยบายใหม่ไปใช้ภาคเรียนหน้า"
   },
   {
    "en": "policy",
    "pos": "n.",
    "th": "นโยบาย",
    "inLesson": true,
    "ex": "The ministry announced a new policy on reading.",
    "exTh": "กระทรวงประกาศนโยบายใหม่เรื่องการอ่าน"
   },
   {
    "en": "regulation",
    "pos": "n.",
    "th": "ระเบียบ",
    "inLesson": true,
    "ex": "Every teacher must follow this regulation.",
    "exTh": "ครูทุกคนต้องทำตามระเบียบนี้"
   },
   {
    "en": "announce",
    "pos": "v.",
    "th": "ประกาศ",
    "inLesson": true,
    "ex": "The school will announce the results on Monday.",
    "exTh": "โรงเรียนจะประกาศผลวันจันทร์"
   },
   {
    "en": "government",
    "pos": "n.",
    "th": "รัฐบาล",
    "inLesson": true,
    "ex": "The government gives free textbooks to students.",
    "exTh": "รัฐบาลแจกหนังสือเรียนฟรีให้นักเรียน"
   },
   {
    "en": "ministry",
    "pos": "n.",
    "th": "กระทรวง",
    "inLesson": true,
    "ex": "The Ministry of Education looks after schools.",
    "exTh": "กระทรวงศึกษาธิการดูแลโรงเรียน"
   },
   {
    "en": "civil servant",
    "pos": "n.",
    "th": "ข้าราชการ",
    "inLesson": true,
    "ex": "A teacher in a public school is a civil servant.",
    "exTh": "ครูในโรงเรียนรัฐเป็นข้าราชการ"
   },
   {
    "en": "department",
    "pos": "n.",
    "th": "กรม ฝ่าย",
    "inLesson": true,
    "ex": "She works in the finance department.",
    "exTh": "เธอทำงานในฝ่ายการเงิน"
   },
   {
    "en": "committee",
    "pos": "n.",
    "th": "คณะกรรมการ",
    "inLesson": true,
    "ex": "The committee will choose the best project.",
    "exTh": "คณะกรรมการจะเลือกโครงงานที่ดีที่สุด"
   },
   {
    "en": "agenda",
    "pos": "n.",
    "th": "วาระการประชุม",
    "inLesson": true,
    "ex": "The first item on the agenda is the budget.",
    "exTh": "วาระแรกของการประชุมคืองบประมาณ"
   },
   {
    "en": "document",
    "pos": "n.",
    "th": "เอกสาร",
    "inLesson": true,
    "ex": "Please sign this document.",
    "exTh": "กรุณาลงชื่อในเอกสารนี้"
   },
   {
    "en": "approve",
    "pos": "v.",
    "th": "อนุมัติ",
    "inLesson": true,
    "ex": "The principal must approve the trip.",
    "exTh": "ผู้อำนวยการต้องอนุมัติการเดินทางนี้"
   },
   {
    "en": "appoint",
    "pos": "v.",
    "th": "แต่งตั้ง",
    "inLesson": true,
    "ex": "They will appoint a new head teacher.",
    "exTh": "พวกเขาจะแต่งตั้งหัวหน้าครูคนใหม่"
   },
   {
    "en": "promote",
    "pos": "v.",
    "th": "เลื่อนตำแหน่ง",
    "inLesson": true,
    "ex": "She was promoted to head of the department.",
    "exTh": "เธอได้เลื่อนตำแหน่งเป็นหัวหน้าฝ่าย"
   },
   {
    "en": "applicant",
    "pos": "n.",
    "th": "ผู้สมัคร",
    "inLesson": true,
    "ex": "Each applicant must take a written test.",
    "exTh": "ผู้สมัครทุกคนต้องสอบข้อเขียน"
   },
   {
    "en": "qualification",
    "pos": "n.",
    "th": "คุณสมบัติ",
    "inLesson": true,
    "ex": "A teaching degree is a basic qualification.",
    "exTh": "ปริญญาด้านการสอนเป็นคุณสมบัติพื้นฐาน"
   },
   {
    "en": "salary",
    "pos": "n.",
    "th": "เงินเดือน",
    "inLesson": true,
    "ex": "Teachers receive their salary at the end of the month.",
    "exTh": "ครูได้รับเงินเดือนทุกสิ้นเดือน"
   },
   {
    "en": "procedure",
    "pos": "n.",
    "th": "ขั้นตอน",
    "inLesson": true,
    "ex": "Follow the procedure to request leave.",
    "exTh": "ทำตามขั้นตอนเพื่อขอลา"
   },
   {
    "en": "authority",
    "pos": "n.",
    "th": "อำนาจหน้าที่",
    "inLesson": true,
    "ex": "The principal has the authority to make this decision.",
    "exTh": "ผู้อำนวยการมีอำนาจตัดสินใจเรื่องนี้"
   },
   {
    "en": "citizen",
    "pos": "n.",
    "th": "พลเมือง",
    "inLesson": true,
    "ex": "Every citizen has the right to education.",
    "exTh": "พลเมืองทุกคนมีสิทธิได้รับการศึกษา"
   },
   {
    "en": "budget",
    "pos": "n.",
    "th": "งบประมาณ",
    "inLesson": true,
    "ex": "The school has a small budget for new books.",
    "exTh": "โรงเรียนมีงบประมาณซื้อหนังสือใหม่ไม่มาก"
   },
   {
    "en": "official",
    "pos": "n.",
    "th": "เจ้าหน้าที่",
    "inLesson": false,
    "ex": "An official from the district office visited the school.",
    "exTh": "เจ้าหน้าที่จากเขตพื้นที่มาเยี่ยมโรงเรียน"
   },
   {
    "en": "public service",
    "pos": "n.",
    "th": "บริการสาธารณะ",
    "inLesson": false,
    "ex": "Teaching is a public service.",
    "exTh": "การสอนเป็นบริการสาธารณะ"
   },
   {
    "en": "meeting",
    "pos": "n.",
    "th": "การประชุม",
    "inLesson": false,
    "ex": "The staff meeting starts at 3 p.m.",
    "exTh": "การประชุมครูเริ่มบ่ายสามโมง"
   },
   {
    "en": "minutes",
    "pos": "n.",
    "th": "บันทึกการประชุม",
    "inLesson": false,
    "ex": "The secretary writes the minutes of the meeting.",
    "exTh": "เลขานุการจดบันทึกการประชุม"
   },
   {
    "en": "report",
    "pos": "n.",
    "th": "รายงาน",
    "inLesson": false,
    "ex": "Please send the report to the office by Friday.",
    "exTh": "กรุณาส่งรายงานให้สำนักงานภายในวันศุกร์"
   },
   {
    "en": "request",
    "pos": "n.",
    "th": "คำร้อง คำขอ",
    "inLesson": false,
    "ex": "He sent a request for a new computer.",
    "exTh": "เขาส่งคำขอคอมพิวเตอร์เครื่องใหม่"
   },
   {
    "en": "permit",
    "pos": "n.",
    "th": "ใบอนุญาต",
    "inLesson": false,
    "ex": "You need a permit to use the hall.",
    "exTh": "ต้องมีใบอนุญาตจึงจะใช้หอประชุมได้"
   },
   {
    "en": "contract",
    "pos": "n.",
    "th": "สัญญา",
    "inLesson": false,
    "ex": "The school signed a contract with the bus company.",
    "exTh": "โรงเรียนเซ็นสัญญากับบริษัทรถ"
   },
   {
    "en": "law",
    "pos": "n.",
    "th": "กฎหมาย",
    "inLesson": false,
    "ex": "The law says children must go to school.",
    "exTh": "กฎหมายกำหนดให้เด็กต้องไปโรงเรียน"
   },
   {
    "en": "decree",
    "pos": "n.",
    "th": "พระราชกฤษฎีกา",
    "inLesson": false,
    "ex": "The new office was set up by a royal decree.",
    "exTh": "หน่วยงานใหม่ตั้งขึ้นด้วยพระราชกฤษฎีกา"
   },
   {
    "en": "discipline",
    "pos": "n.",
    "th": "วินัย",
    "inLesson": false,
    "ex": "Breaking this rule is a matter of discipline.",
    "exTh": "การฝ่าฝืนกฎข้อนี้เป็นเรื่องวินัย"
   },
   {
    "en": "penalty",
    "pos": "n.",
    "th": "โทษ บทลงโทษ",
    "inLesson": false,
    "ex": "The penalty for being late is extra work.",
    "exTh": "บทลงโทษของการมาสายคือทำงานเพิ่ม"
   },
   {
    "en": "appeal",
    "pos": "v.",
    "th": "อุทธรณ์",
    "inLesson": false,
    "ex": "You can appeal within 30 days.",
    "exTh": "คุณอุทธรณ์ได้ภายใน 30 วัน"
   },
   {
    "en": "transparency",
    "pos": "n.",
    "th": "ความโปร่งใส",
    "inLesson": false,
    "ex": "Transparency means people can check how money is spent.",
    "exTh": "ความโปร่งใสคือประชาชนตรวจได้ว่าใช้เงินไปอย่างไร"
   },
   {
    "en": "accountability",
    "pos": "n.",
    "th": "ความรับผิดชอบต่อผลงาน",
    "inLesson": false,
    "ex": "Accountability means you answer for your work.",
    "exTh": "ความรับผิดชอบต่อผลงานคือการตอบได้ว่างานของเราเป็นอย่างไร"
   },
   {
    "en": "efficiency",
    "pos": "n.",
    "th": "ประสิทธิภาพ",
    "inLesson": false,
    "ex": "The new system improves efficiency.",
    "exTh": "ระบบใหม่ช่วยเพิ่มประสิทธิภาพ"
   },
   {
    "en": "inspect",
    "pos": "v.",
    "th": "ตรวจสอบ",
    "inLesson": false,
    "ex": "Officials will inspect the school building.",
    "exTh": "เจ้าหน้าที่จะมาตรวจสอบอาคารเรียน"
   },
   {
    "en": "resign",
    "pos": "v.",
    "th": "ลาออก",
    "inLesson": false,
    "ex": "He decided to resign and move home.",
    "exTh": "เขาตัดสินใจลาออกแล้วย้ายกลับบ้าน"
   },
   {
    "en": "pension",
    "pos": "n.",
    "th": "เงินบำนาญ",
    "inLesson": false,
    "ex": "Retired teachers receive a pension every month.",
    "exTh": "ครูที่เกษียณแล้วได้รับเงินบำนาญทุกเดือน"
   }
  ]
 }
];
