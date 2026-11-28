(() => {
  const root = document.getElementById("quizPlayer");
  if (!root) return;

  let cards = [], index = 0, shown = false, reviewed = new Set();

  if (!document.getElementById("waraq-flashcards-style")) {
    const style = document.createElement("style");
    style.id = "waraq-flashcards-style";
    style.textContent = `
      #quizPlayer .wf-wrap{direction:rtl;max-width:650px;margin:22px auto;padding:18px;border-radius:28px;background:linear-gradient(145deg,#fff8e8,#f3edff);box-shadow:0 12px 35px #49318b20;overflow:hidden;font-family:inherit}
      #quizPlayer .wf-heading{text-align:center;color:#49318b;font-size:25px;font-weight:900;margin:4px 0 8px}
      #quizPlayer .wf-sub{text-align:center;color:#786b91;font-size:14px;margin-bottom:18px}
      #quizPlayer .wf-progress{height:10px;background:#e4dcf5;border-radius:20px;overflow:hidden;margin:12px 0 20px}
      #quizPlayer .wf-progress span{display:block;height:100%;background:linear-gradient(90deg,#a78bfa,#6d4bd1);border-radius:20px;transition:width .3s}
      #quizPlayer .wf-card{position:relative;min-height:260px;padding:25px 20px;border-radius:27px;background:linear-gradient(145deg,#7954d9,#5134a6);color:white;box-shadow:0 12px 22px #5134a640;overflow:hidden;text-align:center}
      #quizPlayer .wf-card:before,#quizPlayer .wf-card:after{content:"";position:absolute;border-radius:50%;background:#ffffff16}
      #quizPlayer .wf-card:before{width:130px;height:130px;top:-55px;right:-35px}
      #quizPlayer .wf-card:after{width:95px;height:95px;bottom:-40px;left:-25px}
      #quizPlayer .wf-number{position:relative;z-index:1;display:inline-block;background:#ffffff25;border:1px solid #ffffff45;border-radius:30px;padding:7px 16px;font-size:13px}
      #quizPlayer .wf-mascot{position:relative;z-index:1;font-size:48px;margin:13px 0 7px}
      #quizPlayer .wf-question{position:relative;z-index:1;font-size:23px;line-height:1.65;font-weight:900;margin:8px 0 18px;overflow-wrap:anywhere}
      #quizPlayer .wf-answer{margin-top:16px;padding:20px;border-radius:23px;background:linear-gradient(145deg,#d9fbe8,#a8edc7);color:#145b3c;border:2px solid #79d6a4;box-shadow:0 7px 15px #145b3c18;text-align:center}
      #quizPlayer .wf-answer-title{font-weight:900;font-size:17px;margin-bottom:9px}
      #quizPlayer .wf-answer-text{font-size:19px;font-weight:700;line-height:1.7;overflow-wrap:anywhere}
      #quizPlayer .wf-btn{border:0;border-radius:16px;padding:12px 17px;font-size:15px;font-weight:800;cursor:pointer;font-family:inherit;transition:transform .15s,opacity .15s}
      #quizPlayer .wf-btn:active{transform:scale(.96)}
      #quizPlayer .wf-btn:disabled{opacity:.4;cursor:not-allowed}
      #quizPlayer .wf-primary{background:linear-gradient(135deg,#7954d9,#5134a6);color:white;box-shadow:0 5px 12px #5134a630}
      #quizPlayer .wf-green{background:linear-gradient(135deg,#35bd79,#168653);color:white}
      #quizPlayer .wf-light{background:white;color:#59438d;border:1px solid #e4dcf5}
      #quizPlayer .wf-controls{display:flex;gap:9px;justify-content:center;flex-wrap:wrap;margin-top:17px}
      #quizPlayer .wf-tools{display:flex;gap:9px;justify-content:center;flex-wrap:wrap;margin-top:12px}
      #quizPlayer .wf-footer{text-align:center;color:#776b91;font-size:13px;margin-top:15px}
      #quizPlayer .wf-finish{text-align:center;padding:30px 15px;background:linear-gradient(145deg,#fff,#f0eaff);border-radius:24px}
      #quizPlayer .wf-finish .wf-mascot{font-size:65px}
      #quizPlayer .wf-finish h3{color:#50349f;font-size:25px}
      @media(max-width:420px){#quizPlayer .wf-wrap{padding:12px}#quizPlayer .wf-card{padding:20px 14px;min-height:235px}#quizPlayer .wf-question{font-size:20px}#quizPlayer .wf-btn{padding:11px 13px;font-size:14px}}
    `;
    document.head.appendChild(style);
  }

  const el = (tag, cls, value) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (value !== undefined) n.textContent = value;
    return n;
  };

  function speak(text) {
    if (!("speechSynthesis" in window)) {
      alert("خاصية القراءة الصوتية غير مدعومة في هذا المتصفح.");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = document.documentElement.lang || "ar-EG";
    utterance.rate = 0.88;
    window.speechSynthesis.speak(utterance);
  }

  function makeButton(label, cls, action, disabled = false) {
    const b = el("button", "wf-btn " + cls, label);
    b.type = "button";
    b.disabled = disabled;
    b.addEventListener("click", action);
    return b;
  }


  function mascotFor(card) {
    const content = ((card.question || "") + " " + (card.answer || "")).toLowerCase();

    const topics = [
      { words: ["رياضيات","حساب","جمع","طرح","ضرب","قسمة","معادلة","جذر","هندسة","رقم","عدد","math","equation","number"], icons: ["🔢","📐","🧮","➗"] },
      { words: ["فضاء","كوكب","نجوم","الشمس","القمر","مجرة","space","planet","star"], icons: ["🚀","🪐","🌟","👨‍🚀"] },
      { words: ["نبات","زهرة","شجرة","جذر النبات","ورقة","زراعة","plant","flower","tree"], icons: ["🌱","🌻","🌳","🪴"] },
      { words: ["حيوان","ثدييات","طيور","سمك","غابة","حشرة","animal","bird","fish"], icons: ["🦊","🐼","🦁","🦋"] },
      { words: ["جغرافيا","خريطة","دولة","قارة","نهر","بحر","محيط","مناخ","geography","country","map"], icons: ["🌍","🗺️","🧭","🏔️"] },
      { words: ["تاريخ","حضارة","فرعون","فرعونية","معركة","ملك","حرب","history","ancient"], icons: ["🏺","👑","🏛️","⚔️"] },
      { words: ["لغة","نحو","كلمة","حرف","جملة","ترجمة","قواعد","english","grammar","vocabulary"], icons: ["📚","✏️","🔤","📝"] },
      { words: ["كيمياء","عنصر","ذرة","مركب","تفاعل","chemistry","atom"], icons: ["⚗️","🧪","🔬","🧫"] },
      { words: ["فيزياء","طاقة","قوة","حركة","سرعة","كهرباء","physics","energy"], icons: ["⚡","🔭","🧲","💡"] },
      { words: ["حاسب","كمبيوتر","برمجة","تقنية","إنترنت","computer","code","programming"], icons: ["💻","🤖","⌨️","🖥️"] }
    ];

    for (const topic of topics) {
      if (topic.words.some(word => content.includes(word))) {
        return topic.icons[Math.floor(Math.random() * topic.icons.length)];
      }
    }
    return ["🦊","🐼","🐸","🐧","🦉"][Math.floor(Math.random() * 5)];
  }

  function render() {
    root.classList.remove("hidden");
    root.replaceChildren();

    const wrap = el("section", "wf-wrap");
    wrap.append(el("div", "wf-heading", "🌈 بطاقات وراق الممتعة"));
    wrap.append(el("div", "wf-sub", "اتعلم واكتشف الإجابة بطريقة ممتعة!"));

    if (!cards.length) {
      wrap.append(el("p", "wf-footer", "لم يتم العثور على بطاقات في هذا الملف."));
      root.append(wrap);
      return;
    }

    const card = cards[index];
    const progress = el("div", "wf-progress");
    const bar = el("span");
    bar.style.width = ((index + 1) / cards.length * 100) + "%";
    progress.append(bar);
    wrap.append(progress);

    const panel = el("div", "wf-card");
    panel.append(el("div", "wf-number", "⭐ البطاقة " + (index + 1) + " من " + cards.length));
    panel.append(el("div", "wf-mascot", mascotFor(card)));
    panel.append(el("div", "wf-question", card.question || "سؤال"));
    wrap.append(panel);

    if (shown) {
      const answer = el("div", "wf-answer");
      answer.append(el("div", "wf-answer-title", "🎉 أحسنت! دي الإجابة"));
      answer.append(el("div", "wf-answer-text", card.answer || "لا توجد إجابة"));
      wrap.append(answer);
      reviewed.add(index);
    }

    const controls = el("div", "wf-controls");
    controls.append(makeButton(shown ? "🙈 إخفاء الإجابة" : "💡 أظهر الإجابة", shown ? "wf-light" : "wf-green", () => {
      shown = !shown;
      render();
    }));
    controls.append(makeButton("🔊 اسمع السؤال", "wf-light", () => speak(card.question || "")));
    if (shown) {
      controls.append(makeButton("🔊 اسمع الإجابة", "wf-light", () => speak(card.answer || "")));
    }
    wrap.append(controls);

    const navigation = el("div", "wf-controls");
    navigation.append(makeButton("❮ السابق", "wf-light", () => {
      index--;
      shown = false;
      render();
    }, index === 0));

    navigation.append(makeButton(index === cards.length - 1 ? "🏆 إنهاء المراجعة" : "التالي ❯", "wf-primary", () => {
      if (index === cards.length - 1) {
        finish(wrap);
      } else {
        index++;
        shown = false;
        render();
      }
    }));
    wrap.append(navigation);

    const tools = el("div", "wf-tools");
    tools.append(makeButton("🔀 خلط البطاقات", "wf-light", () => {
      for (let i = cards.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [cards[i], cards[j]] = [cards[j], cards[i]];
      }
      index = 0;
      shown = false;
      reviewed.clear();
      render();
    }));
    wrap.append(tools);
    wrap.append(el("div", "wf-footer", "💜 تمت مراجعة " + reviewed.size + " من " + cards.length + " بطاقة"));
    root.append(wrap);
  }

  function finish(wrap) {
    wrap.replaceChildren();
    const done = el("div", "wf-finish");
    done.append(el("div", "wf-mascot", "🏆"));
    done.append(el("h3", "", "برافو عليك!"));
    done.append(el("p", "wf-answer-text", "أنهيت مراجعة البطاقات!"));
    done.append(el("p", "wf-footer", "راجعت " + reviewed.size + " من " + cards.length + " بطاقة"));
    done.append(makeButton("🔄 ابدأ من جديد", "wf-primary", () => {
      index = 0;
      shown = false;
      reviewed.clear();
      render();
    }));
    wrap.append(done);
  }

  window.renderWaraqFlashcards = (data) => {
    cards = Array.isArray(data?.cards) ? data.cards : [];
    index = 0;
    shown = false;
    reviewed.clear();
    render();
    root.scrollIntoView({ behavior: "smooth", block: "start" });
  };
})();
