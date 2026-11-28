import "node:process";
process.loadEnvFile(".env");
import express from "express";
import multer from "multer";
import { GoogleGenAI } from "@google/genai";
import { PDFDocument } from "pdf-lib";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const app = express();
const MAX_UPLOAD = 100 * 1024 * 1024;
const MAX_PART = 45 * 1024 * 1024;
const MAX_PAGES = 35;

const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: MAX_UPLOAD },
  fileFilter: (_req, file, cb) => {
    const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    cb(allowed.includes(file.mimetype) ? null : new Error("نوع الملف غير مدعوم"), allowed.includes(file.mimetype));
  }
});

app.use(express.static("public"));
app.use(express.json());

const taskInstructions = {
  summary: "لخّص المستند بوضوح مع تنظيم الأفكار والعناوين.",
  extract: "استخرج البيانات المهمة بدقة مثل الأسماء والتواريخ والمبالغ والأرقام.",
  table: "حلّل جميع البيانات الواردة في المستند أولاً، وافهم العلاقات بينها، ثم أعد تنظيمها في جدول HTML حقيقي باستخدام وسوم table وthead وtbody وtr وth وtd. اختر عناوين الأعمدة المناسبة تلقائياً حسب محتوى المستند، وضع كل معلومة في الخانة الصحيحة، وحافظ على ترتيب البيانات والأرقام والوحدات والقوانين الرياضية. لا تكتب الجدول بصيغة Markdown ولا تضعه كنص مفصول بعلامات |. لا تخترع أو تستنتج بيانات غير موجودة، واترك الخانات الناقصة فارغة. أعد الجدول فقط دون مقدمات أو علامات Markdown.",
  ask: "",
  questions: `أنشئ اختباراً تعليمياً تفاعلياً من محتوى المستند فقط. أنشئ مزيجاً من أربعة أنواع: اختيار من متعدد بأربعة خيارات، وصح أو خطأ، وأكمل، وأسئلة مقالية. اجعل الأسئلة واضحة ومتنوعة ومتدرجة الصعوبة، ولا تكرر السؤال أو تختبر المعلومة نفسها مرتين. لكل سؤال احتفظ بالإجابة الصحيحة والتفسير المستند إلى المستند. في أسئلة أكمل، حدد الإجابة المقبولة بوضوح. وفي الأسئلة المقالية، أنشئ معيار تقييم يحدد العناصر الأساسية المطلوبة، واقترح درجة من 10، مع قبول الإجابات الصحيحة بصياغات مختلفة. لا تكشف الإجابة ضمن نص السؤال أو الخيارات. لا تخترع معلومات غير موجودة في المستند. أخرج النتيجة بصيغة JSON صحيحة فقط، دون Markdown أو مقدمات، وباللغة المطلوبة. استخدم البنية التالية: {"questions":[{"type":"multiple_choice","question":"...","options":["...","...","...","..."],"answer":"...","explanation":"...","points":1},{"type":"true_false","question":"...","answer":"true","explanation":"...","points":1},{"type":"fill_blank","question":"...","answer":"...","acceptedAnswers":["..."],"explanation":"...","points":1},{"type":"essay","question":"...","answer":"...","rubric":["..."],"explanation":"...","points":10}]}. كرر الأنواع الأربعة بصورة متوازنة حسب محتوى المستند.`,
  keypoints: "استخرج أهم النقاط، والتعريفات، والتواريخ، والأرقام، ورتّبها تحت عناوين واضحة.",

  flashcards: "أنشئ بطاقات مراجعة تعليمية من محتوى المستند فقط. عدد البطاقات المطلوب يحدده المستخدم. كل بطاقة تحتوي على سؤال واضح ومحدد وإجابة دقيقة ومختصرة مستندة حصرياً إلى المستند. غطِّ أهم المعلومات والتعريفات والمفاهيم والتواريخ والعلاقات. لا تكرر المعلومات ولا تضف أي معلومة خارجية. أخرج JSON صحيحاً فقط باللغة المطلوبة، دون Markdown أو مقدمات، بالبنية: {\"cards\":[{\"question\":\"...\",\"answer\":\"...\"}]}.",
};


function parseFlashcardsResult(raw) {
  let text = String(raw || "").trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("تعذر قراءة بطاقات المراجعة.");
    data = JSON.parse(text.slice(start, end + 1));
  }
  if (!Array.isArray(data.cards)) throw new Error("صيغة بطاقات المراجعة غير صحيحة.");
  const cards = data.cards.filter(card =>
    card && typeof card.question === "string" && card.question.trim() &&
    typeof card.answer === "string" && card.answer.trim()
  );
  if (!cards.length) throw new Error("لم يتم إنشاء بطاقات صالحة من المستند.");
  return cards;
}

function parseQuizResult(raw) {
  let text = String(raw || "").trim();
  text = text.replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end <= start) {
      throw new Error("تعذر قراءة أسئلة الاختبار من الذكاء الاصطناعي.");
    }
    try {
      data = JSON.parse(text.slice(start, end + 1));
    } catch {
      throw new Error("صيغة أسئلة الاختبار غير سليمة. حاول مرة أخرى.");
    }
  }

  if (!data || !Array.isArray(data.questions) || data.questions.length === 0) {
    throw new Error("لم يتم إنشاء أسئلة صالحة من المستند.");
  }

  const allowed = ["multiple_choice", "true_false", "fill_blank", "essay"];

  for (const q of data.questions) {
    if (!q || !allowed.includes(q.type) || typeof q.question !== "string" || !q.question.trim() || typeof q.answer !== "string") {
      throw new Error("بعض أسئلة الاختبار ناقصة أو غير صالحة. حاول مرة أخرى.");
    }

    if (q.type === "multiple_choice" && (!Array.isArray(q.options) || q.options.length !== 4)) {
      throw new Error("أحد أسئلة الاختيار من متعدد لا يحتوي على أربعة خيارات.");
    }

    if (q.type === "essay" && !Array.isArray(q.rubric)) {
      throw new Error("معيار تقييم أحد الأسئلة المقالية غير مكتمل.");
    }
  }

  return data.questions;
}

async function splitPdf(inputPath, workDir) {
  const bytes = await fs.readFile(inputPath);
  const source = await PDFDocument.load(bytes);
  const totalPages = source.getPageCount();
  const chunks = [];

  async function saveRange(start, end) {
    const part = await PDFDocument.create();
    const indexes = Array.from({ length: end - start + 1 }, (_, i) => start + i);
    const copied = await part.copyPages(source, indexes);
    copied.forEach(page => part.addPage(page));
    const output = await part.save();

    if (output.length > MAX_PART) {
      if (start === end) throw new Error(`الصفحة رقم ${start + 1} أكبر من الحد المسموح للجزء الواحد.`);
      const middle = Math.floor((start + end) / 2);
      await saveRange(start, middle);
      await saveRange(middle + 1, end);
      return;
    }

    const filename = path.join(workDir, `part-${start + 1}-${end + 1}.pdf`);
    await fs.writeFile(filename, output);
    chunks.push({ path: filename, start: start + 1, end: end + 1 });
  }

  for (let start = 0; start < totalPages; start += MAX_PAGES) {
    await saveRange(start, Math.min(start + MAX_PAGES - 1, totalPages - 1));
  }
  return chunks;
}

async function retryGemini(operation, attempts = 4) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const status = Number(error.status ?? error.statusCode ?? error.code);
      const message = String(error.message || "");
      const temporary = [429, 500, 502, 503, 504].includes(status) ||
        /UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand/i.test(message);
      if (!temporary || attempt === attempts - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, 1500 * (2 ** attempt)));
    }
  }
}

async function analyzeFile(ai, localPath, mimeType, prompt) {
  let remoteFile;
  try {
    remoteFile = await retryGemini(() => ai.files.upload({
      file: localPath,
      config: { mimeType }
    }));
    const response = await retryGemini(() => ai.models.generateContent({
      model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      contents: [{
        role: "user",
        parts: [
          { fileData: { fileUri: remoteFile.uri, mimeType: remoteFile.mimeType || mimeType } },
          { text: prompt }
        ]
      }]
    }));
    return response.text || "لم يتم استخراج نتيجة من هذا الجزء.";
  } finally {
    if (remoteFile?.name) {
      try { await ai.files.delete({ name: remoteFile.name }); }
      catch (error) { console.error("Remote file cleanup failed:", error.message); }
    }
  }
}

app.post("/api/grade-answer", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: "مفتاح Gemini غير مضبوط." });
    const question = String(req.body.question || "").slice(0, 4000);
    const answer = String(req.body.answer || "").slice(0, 8000);
    const userAnswer = String(req.body.userAnswer || "").slice(0, 8000);
    const rubric = Array.isArray(req.body.rubric) ? req.body.rubric.map(x => String(x).slice(0, 1000)).slice(0, 20) : [];
    const languages = ["Arabic","English","French","Spanish","Italian","Chinese","Russian","Japanese","Korean","Portuguese"];
    const language = languages.includes(req.body.language) ? req.body.language : "Arabic";
    const maxScore = Math.min(20, Math.max(1, Number(req.body.points) || 1));
    if (!question.trim() || !answer.trim() || !userAnswer.trim()) return res.status(400).json({ error: "السؤال والإجابة النموذجية وإجابتك مطلوبة." });
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const prompt = "قيّم إجابة الطالب اعتماداً حصرياً على الإجابة النموذجية ومعيار التقييم. لا تستخدم معلومات خارجية.\nلغة الرد: " + language + "\nالسؤال: " + JSON.stringify(question) + "\nالإجابة النموذجية: " + JSON.stringify(answer) + "\nمعيار التقييم: " + JSON.stringify(rubric) + "\nإجابة الطالب: " + JSON.stringify(userAnswer) + "\nالدرجة القصوى: " + maxScore + "\nاقبل الصياغات المختلفة الصحيحة وامنح درجات جزئية للمقال. أعد JSON فقط بالشكل: {\"score\":0,\"feedback\":\"توضيح مختصر\"}";
    const response = await retryGemini(() => ai.models.generateContent({ model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite", contents: [{ role: "user", parts: [{ text: prompt }] }] }));
    let raw = String(response.text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    let result;
    try { result = JSON.parse(raw); } catch { throw new Error("تعذر قراءة نتيجة التقييم."); }
    const score = Number(result.score);
    if (!Number.isFinite(score) || typeof result.feedback !== "string") throw new Error("نتيجة التقييم غير مكتملة.");
    const safeScore = Math.min(maxScore, Math.max(0, score));
    res.json({ score: safeScore, maxScore, correct: safeScore === maxScore, feedback: result.feedback.slice(0, 3000) });
  } catch (error) {
    console.error("Grade answer error:", error);
    res.status(500).json({ error: error.message || "تعذر تقييم الإجابة." });
  }
});
app.post("/api/analyze", upload.single("document"), async (req, res) => {
  let workDir;
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: "مفتاح Gemini غير مضبوط على السيرفر." });
    }
    if (!req.file) return res.status(400).json({ error: "ارفع ملف PDF أو صورة أولاً." });

    const task = Object.prototype.hasOwnProperty.call(taskInstructions, req.body.task) ? req.body.task : "summary";
    const supportedLanguages = ["Arabic", "English", "French", "Spanish", "Italian", "Chinese", "Russian", "Japanese", "Korean", "Portuguese"];
    const language = supportedLanguages.includes(req.body.language) ? req.body.language : "Arabic";
    const length = ["short", "medium", "detailed"].includes(req.body.length) ? req.body.length : "medium";
    const question = String(req.body.question || "").slice(0, 2000);
    const allowedQuizTypes = ["multiple_choice", "true_false", "fill_blank", "essay"];
    let quizTypes = allowedQuizTypes;
    let quizCount = 10;
    let quizDifficulty = "medium";

    if (task === "questions") {
      const submittedTypes = Array.isArray(req.body.quizTypes)
        ? req.body.quizTypes
        : req.body.quizTypes ? [req.body.quizTypes] : [];

      quizTypes = [...new Set(submittedTypes.filter(type => allowedQuizTypes.includes(type)))];

      if (!quizTypes.length) {
        return res.status(400).json({ error: "اختر نوع سؤال واحداً على الأقل." });
      }

      const requestedCount = Number(req.body.quizCount);
      quizCount = [5, 10, 15, 20].includes(requestedCount) ? requestedCount : 10;

      quizDifficulty = ["easy", "medium", "hard"].includes(req.body.quizDifficulty)
        ? req.body.quizDifficulty
        : "medium";
    }


    if (task === "ask" && !question.trim()) {
      return res.status(400).json({ error: "اكتب السؤال الذي تريد الإجابة عنه." });
    }

    const lengthInstruction = {
      short: "اجعل التلخيص قصيراً جداً، مع الاحتفاظ بأهم الأفكار فقط.",
      medium: "اجعل التلخيص متوسط الطول ويغطي الأفكار الأساسية والتفاصيل المهمة.",
      detailed: "اكتب تلخيصاً تفصيلياً ومنظماً يغطي الأفكار الرئيسية والتفاصيل المهمة."
    }[length];

    const quizTypeNames = {
      multiple_choice: "اختيار من متعدد بأربعة خيارات",
      true_false: "صح أو خطأ",
      fill_blank: "أكمل الفراغ",
      essay: "أسئلة مقالية"
    };

    const difficultyNames = {
      easy: "سهل",
      medium: "متوسط",
      hard: "صعب"
    };

    const quizInstruction = `أنشئ اختباراً من محتوى المستند فقط.
عدد الأسئلة بالضبط: ${quizCount}.
الأنواع المسموحة: ${quizTypes.map(type => quizTypeNames[type]).join("، ")}.
مستوى الصعوبة: ${difficultyNames[quizDifficulty]}.
وزع الأسئلة بين الأنواع المختارة، ولا تكرر المعلومات.
لا تضف أي معلومة من خارج المستند.
أخرج JSON صحيحاً فقط باللغة المطلوبة، دون Markdown أو مقدمات.
استخدم البنية:
{"questions":[{"type":"multiple_choice","question":"...","options":["...","...","...","..."],"answer":"نص الخيار الصحيح","explanation":"...","points":1},{"type":"true_false","question":"...","answer":"true","explanation":"...","points":1},{"type":"fill_blank","question":"...","answer":"...","acceptedAnswers":["..."],"explanation":"...","points":1},{"type":"essay","question":"...","answer":"...","rubric":["..."],"explanation":"...","points":10}]}
استخدم الأنواع المختارة فقط، واجعل الإجابات والتفسيرات مستندة إلى الملف.`;

    const flashcardsCount = [5, 10, 15, 20].includes(Number(req.body.flashcardsCount)) ? Number(req.body.flashcardsCount) : 10;
    const flashcardsInstruction = `أنشئ بالضبط ${flashcardsCount} بطاقة مراجعة من المستند فقط. أخرج JSON صحيحاً باللغة المطلوبة فقط بالشكل {"cards":[{"question":"...","answer":"..."}]}. اجعل السؤال واضحاً والإجابة دقيقة ومختصرة، وغطِّ أهم المعلومات دون تكرار أو معلومات خارجية.`;

    const taskInstruction = task === "ask"
      ? `أجب عن السؤال التالي اعتماداً على المستند فقط: ${question}. إذا لم تجد الإجابة فاذكر أنها غير موجودة.`
      : task === "questions" ? quizInstruction : task === "flashcards" ? flashcardsInstruction : taskInstructions[task];

    const basePrompt = `
أنت ورّاق AI، مساعد ذكي لفهم المستندات.

لغة الإجابة المطلوبة هي: ${language}.

قواعد اللغة مهمة جداً:
- اكتب الإجابة بالكامل باللغة المطلوبة فقط.
- ترجم الكلمات والجمل العادية إلى اللغة المطلوبة، حتى لو كان المستند مكتوباً بلغة مختلفة.
- لا تترك كلمات أو جُملاً باللغة العربية أو بلغة المستند داخل الإجابة إذا كانت اللغة المطلوبة مختلفة.
- لا تستخدم لغة أخرى إلا في أسماء الأشخاص والأماكن والعلامات التجارية والأسماء الرسمية التي يلزم الحفاظ عليها.
- راجع إجابتك قبل إرسالها، وصحح أي كلمة عادية مكتوبة بلغة غير اللغة المطلوبة.

المهمة: ${taskInstruction}
${task === "summary" ? lengthInstruction : ""}
لا تخمّن ولا تضف معلومات غير موجودة في المستند.
إذا كان جزء غير واضح فاذكر ذلك.
استخدم عناوين ونقاطاً واضحة عندما يناسب ذلك.
`;

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), "waraq-ai-"));
    const results = [];

  if (req.file.mimetype === "application/pdf") {
    const chunks = await splitPdf(req.file.path, workDir);
    const perChunkCount = Math.ceil(quizCount / chunks.length);

    for (const chunk of chunks) {
      let prompt = basePrompt;
      if (task === "questions") {
        prompt = prompt.replace(
          "عدد الأسئلة بالضبط: " + quizCount,
          "عدد الأسئلة بالضبط: " + perChunkCount
        );
      }

      prompt += "\nهذا الجزء من المستند، الصفحات " + chunk.start + " إلى " + chunk.end + ". حلل هذا الجزء فقط واحتفظ بأرقام الصفحات عند ذكر المعلومات.";

      const result = await analyzeFile(ai, chunk.path, "application/pdf", prompt);

      if (task === "questions") {
        results.push(parseQuizResult(result));
      } else if (task === "flashcards") {
        results.push(parseFlashcardsResult(result));
      } else {
        results.push("نتيجة الصفحات " + chunk.start + "-" + chunk.end + ":\n" + result);
      }
    }
  } else {
    const result = await analyzeFile(ai, req.file.path, req.file.mimetype, basePrompt);
    results.push(task === "questions" ? parseQuizResult(result) : task === "flashcards" ? parseFlashcardsResult(result) : result);
  }

  if (task === "flashcards") {
    const cards = results.flat().slice(0, flashcardsCount);
    if (cards.length !== flashcardsCount) {
      throw new Error("تم إنشاء " + cards.length + " بطاقة فقط من أصل " + flashcardsCount + ". جرّب ملفاً آخر أو قلّل العدد.");
    }
    return res.json({ flashcards: { cards } });
  }

  if (task === "questions") {
    const questions = results
      .flat()
      .filter(q => quizTypes.includes(q.type))
      .slice(0, quizCount);

    if (questions.length !== quizCount) {
      throw new Error("تم إنشاء " + questions.length + " سؤالاً فقط من أصل " + quizCount + ". جرّب ملفاً آخر أو قلّل عدد الأسئلة.");
    }

    return res.json({ quiz: { questions } });
  }

  let finalResult = results[0];
  if (results.length > 1) {
    const combined = results.join("\n\n---\n\n");
    const finalResponse = await retryGemini(() => ai.models.generateContent({
      model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      contents: [{
        role: "user",
        parts: [{ text: "اجمع نتائج أجزاء المستند في تقرير واحد بلغة " + language + ".\nالمطلوب: " + basePrompt + "\nلا تحذف معلومة مهمة أو تكررها، ولا تخترع معلومات. احتفظ بالأرقام والتواريخ وأرقام الصفحات.\n\n" + combined }]
      }]
    }));
    finalResult = finalResponse.text || combined;
  }
  res.json({ result: finalResult });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message || "حصلت مشكلة أثناء تحليل الملف. حاول مرة أخرى." });
  } finally {
    if (req.file?.path) await fs.unlink(req.file.path).catch(() => {});
    if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  const message = error.code === "LIMIT_FILE_SIZE"
    ? "حجم الملف أكبر من 100 ميجابايت."
    : error.message || "تعذر رفع الملف.";
  res.status(400).json({ error: message });
});

const port = process.env.PORT || 3000;
app.listen(port, "0.0.0.0", () => console.log(`Waraq AI running on ${port}`));
