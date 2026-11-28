(() => {
  const root = document.getElementById("quizPlayer");
  if (!root) return;

  let questions = [];
  let index = 0;
  let score = 0;
  let answered = false;
  let language = "Arabic";

  const el = (tag, cls, value) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value !== undefined) node.textContent = value;
    return node;
  };

  const normalize = value => String(value ?? "").trim().toLocaleLowerCase();

  function renderQuiz(quiz, selectedLanguage) {
    questions = Array.isArray(quiz?.questions) ? quiz.questions : [];
    index = 0;
    score = 0;
    answered = false;
    language = selectedLanguage || "Arabic";
    root.classList.remove("hidden");
    root.replaceChildren();

    if (!questions.length) {
      root.append(el("p", "quiz-feedback incorrect", "لم يتم العثور على أسئلة صالحة في الاختبار."));
      return;
    }
    renderQuestion();
    root.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderQuestion() {
    answered = false;
    root.replaceChildren();

    const q = questions[index];
    const card = el("div", "quiz-card");
    const progress = el("div", "quiz-progress", `السؤال ${index + 1} من ${questions.length}`);
    const heading = el("h3", "quiz-question", q.question || "سؤال");
    const area = el("div", "quiz-answer-area");
    const feedback = el("div", "quiz-feedback hidden");
    const actions = el("div", "quiz-actions");

    card.append(progress, heading, area, feedback, actions);
    root.append(card);

    const finishAnswer = (earned, message, correctAnswer) => {
      if (answered) return;
      answered = true;
      const points = Math.max(1, Number(q.points) || 1);
      const safeEarned = Math.min(points, Math.max(0, Number(earned) || 0));
      score += safeEarned;

      feedback.classList.remove("hidden");
      feedback.classList.add(safeEarned >= points ? "correct" : "incorrect");
      feedback.append(el("strong", "", safeEarned >= points ? "إجابة صحيحة" : "تحتاج إلى مراجعة"));
      feedback.append(el("p", "", message || ""));
      if (correctAnswer) {
        feedback.append(el("p", "", "الإجابة النموذجية: " + correctAnswer));
      }
      if (q.explanation) {
        feedback.append(el("p", "", "التوضيح: " + q.explanation));
      }

      area.querySelectorAll("button,input,textarea").forEach(control => {
        control.disabled = true;
      });

      const next = el("button", "primary quiz-next",
        index === questions.length - 1 ? "عرض النتيجة النهائية" : "السؤال التالي");
      next.type = "button";
      next.addEventListener("click", () => {
        index++;
        if (index < questions.length) renderQuestion();
        else renderFinal();
      });
      actions.append(next);
    };

    const checkLocal = (value) => {
      const correct = normalize(value) === normalize(q.answer);
      finishAnswer(correct ? (Number(q.points) || 1) : 0,
        correct ? "أحسنت! إجابتك مطابقة للإجابة الصحيحة." : "الإجابة غير مطابقة.",
        q.answer);
    };

    if (q.type === "multiple_choice" || q.type === "true_false") {
      let options = Array.isArray(q.options) ? q.options : [];
      if (q.type === "true_false" && !options.length) options = ["true", "false"];

      options.forEach(option => {
        const value = String(option);
        const display = q.type === "true_false"
          ? ({true:"صح", false:"خطأ"}[normalize(value)] || value)
          : value;
        const choice = el("button", "quiz-choice", display);
        choice.type = "button";
        choice.addEventListener("click", () => checkLocal(value));
        area.append(choice);
      });
    } else if (q.type === "fill_blank" || q.type === "essay") {
      const field = el(q.type === "essay" ? "textarea" : "input", "quiz-input");
      field.placeholder = q.type === "essay" ? "اكتب إجابتك هنا..." : "اكتب الإجابة...";
      if (q.type === "essay") field.rows = 5;
      area.append(field);

      const submit = el("button", "primary", "إرسال الإجابة والتقييم");
      submit.type = "button";
      submit.addEventListener("click", async () => {
        const userAnswer = field.value.trim();
        if (!userAnswer) {
          feedback.classList.remove("hidden");
          feedback.textContent = "اكتب إجابتك أولاً.";
          return;
        }
        submit.disabled = true;
        submit.textContent = "جارٍ تقييم الإجابة...";
        try {
          const response = await fetch("/api/grade-answer", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              question: q.question,
              answer: q.answer,
              userAnswer,
              rubric: q.type === "fill_blank"
                ? (Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : [])
                : (Array.isArray(q.rubric) ? q.rubric : []),
              language,
              points: q.points || 1
            })
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "تعذر تقييم الإجابة.");
          finishAnswer(result.score, result.feedback, q.answer);
        } catch (error) {
          feedback.classList.remove("hidden");
          feedback.classList.add("incorrect");
          feedback.textContent = error.message;
          submit.disabled = false;
          submit.textContent = "إعادة المحاولة";
        }
      });
      actions.append(submit);
    } else {
      area.append(el("p", "quiz-feedback incorrect", "نوع السؤال غير مدعوم."));
      finishAnswer(0, "تعذر تصحيح هذا السؤال.", q.answer);
    }
  }

  function renderFinal() {
    root.replaceChildren();
    const total = questions.reduce((sum, q) => sum + Math.max(1, Number(q.points) || 1), 0);
    const card = el("div", "quiz-card quiz-final");
    card.append(
      el("h2", "", "انتهى اختبار ورّاق!"),
      el("p", "quiz-score", `درجتك: ${score} من ${total}`),
      el("p", "quiz-progress", `عدد الأسئلة: ${questions.length}`)
    );
    const restart = el("button", "primary", "إعادة الاختبار");
    restart.type = "button";
    restart.addEventListener("click", () => {
      index = 0;
      score = 0;
      renderQuestion();
    });
    card.append(restart);
    root.append(card);
  }

  window.renderWaraqQuiz = renderQuiz;
})();
