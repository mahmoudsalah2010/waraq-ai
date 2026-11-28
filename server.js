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
  table: "نظّم البيانات التي يمكن وضعها في جدول نصي واضح. لا تخترع بيانات.",
  ask: "",
  questions: "أنشئ أسئلة وأجوبة مهمة تغطي محتوى المستند. اجعل الإجابات مستندة إلى النص فقط.",
  keypoints: "استخرج أهم النقاط، والتعريفات، والتواريخ، والأرقام، ورتّبها تحت عناوين واضحة."
};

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

app.post("/api/analyze", upload.single("document"), async (req, res) => {
  let workDir;
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ error: "مفتاح Gemini غير مضبوط على السيرفر." });
    }
    if (!req.file) return res.status(400).json({ error: "ارفع ملف PDF أو صورة أولاً." });

    const task = Object.prototype.hasOwnProperty.call(taskInstructions, req.body.task) ? req.body.task : "summary";
    const language = req.body.language === "English" ? "English" : "Arabic";
    const length = ["short", "medium", "detailed"].includes(req.body.length) ? req.body.length : "medium";
    const question = String(req.body.question || "").slice(0, 2000);

    if (task === "ask" && !question.trim()) {
      return res.status(400).json({ error: "اكتب السؤال الذي تريد الإجابة عنه." });
    }

    const lengthInstruction = {
      short: "اجعل التلخيص قصيراً جداً، مع الاحتفاظ بأهم الأفكار فقط.",
      medium: "اجعل التلخيص متوسط الطول ويغطي الأفكار الأساسية والتفاصيل المهمة.",
      detailed: "اكتب تلخيصاً تفصيلياً ومنظماً يغطي الأفكار الرئيسية والتفاصيل المهمة."
    }[length];

    const taskInstruction = task === "ask"
      ? `أجب عن السؤال التالي اعتماداً على المستند فقط: ${question}. إذا لم تجد الإجابة فاذكر أنها غير موجودة.`
      : taskInstructions[task];

    const basePrompt = `
أنت ورّاق AI، مساعد ذكي لفهم المستندات.
أجب بلغة ${language}.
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
      for (const chunk of chunks) {
        const prompt = `${basePrompt}\nهذا الجزء من المستند، الصفحات ${chunk.start} إلى ${chunk.end}. حلل هذا الجزء فقط واحتفظ بأرقام الصفحات عند ذكر المعلومات.`;
        const result = await analyzeFile(ai, chunk.path, "application/pdf", prompt);
        results.push(`نتيجة الصفحات ${chunk.start}-${chunk.end}:\n${result}`);
      }
    } else {
      results.push(await analyzeFile(ai, req.file.path, req.file.mimetype, basePrompt));
    }

    let finalResult = results[0];
    if (results.length > 1) {
      const combined = results.join("\n\n---\n\n");
      const finalResponse = await retryGemini(() => ai.models.generateContent({
        model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
        contents: [{
          role: "user",
          parts: [{ text: `اجمع نتائج أجزاء المستند في تقرير واحد بلغة ${language}.\nالمطلوب: ${basePrompt}\nلا تحذف معلومة مهمة أو تكررها، ولا تخترع معلومات. احتفظ بالأرقام والتواريخ وأرقام الصفحات.\n\n${combined}` }]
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
