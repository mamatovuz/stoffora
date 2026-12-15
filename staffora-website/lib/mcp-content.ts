import type { Lang } from "./content";

/*
 * MCP (Model Context Protocol) — Staffora’ni Claude, ChatGPT, Cursor kabi AI ilovalarga ulash.
 * Bosh sahifadagi bo‘lim va /mcp/ sahifasi shu matnlardan foydalanadi.
 */

export type McpTone = "read" | "write";

export type McpContent = {
  nav: string;
  eyebrow: string;
  title: string;
  desc: string;
  chat: {
    window: string;
    q1: string;
    tool1: string;
    a1: string;
    head: [string, string, string];
    rows: [string, string, string][];
    q2: string;
    tool2: string;
    a2: string;
    tags: Record<McpTone, string>;
  };
  stepsTitle: string;
  steps: { title: string; desc: string }[];
  clientsLabel: string;
  clientsMore: string;
  more: string;
  page: {
    title: string;
    desc: string;
    capsEyebrow: string;
    capsTitle: string;
    caps: { title: string; desc: string; tone: McpTone }[];
    connectEyebrow: string;
    connectTitle: string;
    connectDesc: string;
    urlLabel: string;
    copy: string;
    copied: string;
    guides: { name: string; text: string; code?: string }[];
    securityEyebrow: string;
    securityTitle: string;
    security: { title: string; desc: string }[];
    ctaTitle: string;
    ctaDesc: string;
    ctaButton: string;
    ctaSecondary: string;
  };
};

export const mcpClients = ["Claude", "ChatGPT", "Claude Code", "Cursor", "VS Code"];

export const mcpServerUrl = `${(process.env.NEXT_PUBLIC_APP_URL || "https://app.staffora.uz").replace(/\/+$/, "")}/mcp`;

const codeCli = `claude mcp add --transport http staffora ${mcpServerUrl}`;
const codeJson = `{ "mcpServers": { "staffora": { "url": "${mcpServerUrl}" } } }`;

export const mcpContent: Record<Lang, McpContent> = {
  uz: {
    nav: "AI ulanishlar (MCP)",
    eyebrow: "MCP · AI ulanishlar",
    title: "Claude va ChatGPT endi Staffora bilan ishlaydi.",
    desc: "Staffora’ni sevimli AI ilovangizga ulang. AI kompaniyangiz ma’lumotlarini ko‘radi, tahlil qiladi va siz ruxsat bergan amallarni bajaradi.",
    chat: {
      window: "AI ilova · Staffora ulangan",
      q1: "Bugun qaysi filialda kechikish ko‘p?",
      tool1: "Davomat xulosasi",
      a1: "Chilonzor filialida 4 kishi kechikdi — o‘rtacha 12 daqiqa.",
      head: ["Filial", "Kechikdi", "O‘rtacha"],
      rows: [["Chilonzor", "4", "12 daq"], ["Yunusobod", "2", "7 daq"], ["Sergeli", "1", "5 daq"]],
      q2: "Yunusobod filialiga 09:00–18:00 grafigini biriktir.",
      tool2: "Grafik biriktirish",
      a2: "Bajarildi. O‘zgarish audit jurnaliga «Claude · MCP» belgisi bilan yozildi.",
      tags: { read: "Ko‘rish", write: "O‘zgartirish" },
    },
    stepsTitle: "Uch qadamda ulanadi",
    steps: [
      { title: "Havolani oling", desc: "Panelda Sozlamalar → AI ulanishlar bo‘limidan server manzilini nusxalang." },
      { title: "AI ilovaga qo‘shing", desc: "Claude yoki ChatGPT’da yangi konnektor qo‘shib, manzilni joylang." },
      { title: "Ruxsat bering", desc: "Staffora hisobingiz bilan kirib, «To‘liq» yoki «Faqat ko‘rish» ruxsatini tanlang." },
    ],
    clientsLabel: "Ishlaydi",
    clientsMore: "va MCP’ni qo‘llaydigan boshqa ilovalar",
    more: "MCP haqida batafsil",
    page: {
      title: "Sevimli AI’ingiz endi Staffora’da ishlaydi",
      desc: "MCP orqali Claude, ChatGPT, Cursor kabi AI ilovalar Staffora panelingizga xavfsiz ulanadi: savollarga javob beradi, hisobot tuzadi va kerakli o‘zgarishlarni kiritadi.",
      capsEyebrow: "Nimalar qila oladi",
      capsTitle: "Oddiy tilda so‘rang — AI panelda bajaradi.",
      caps: [
        { title: "Savol va tahlil", desc: "Davomat, kechikish, ish haqi, ta’til va hisobotlar bo‘yicha oddiy tilda so‘rang.", tone: "read" },
        { title: "Xodimlar bazasi", desc: "Xodim qidirish, profil, lavozim, filial va bugungi holatini ko‘rish.", tone: "read" },
        { title: "Davomatni tuzatish", desc: "Kelish-ketish vaqtini kiritish yoki tuzatish — sabab bilan, auditda.", tone: "write" },
        { title: "Ish haqi", desc: "Oylik stavkasini belgilash, avans va bonuslarni ko‘rish va tahlil qilish.", tone: "write" },
        { title: "Grafik va ta’tillar", desc: "Ish grafigini yaratish, biriktirish va ta’til arizalarini ko‘rib chiqish.", tone: "write" },
        { title: "Butun panel", desc: "Kerak bo‘lsa AI panel API’si orqali boshqa amallarni ham bajaradi — rolingiz ruxsati doirasida.", tone: "write" },
      ],
      connectEyebrow: "Ulash",
      connectTitle: "Bitta havola — har qanday AI ilova.",
      connectDesc: "Quyidagi manzilni AI ilovangizga qo‘shing. Kirish Staffora sahifasida tasdiqlanadi, parol AI’ga berilmaydi.",
      urlLabel: "Server manzili",
      copy: "Nusxalash",
      copied: "Nusxalandi",
      guides: [
        { name: "Claude", text: "Settings → Connectors → Add custom connector. Manzilni joylang va Connect’ni bosing." },
        { name: "ChatGPT", text: "Settings → Apps & Connectors → Advanced’da Developer mode’ni yoqing, so‘ng Create bilan manzilni qo‘shing." },
        { name: "Claude Code", text: "Terminalda bitta buyruq:", code: codeCli },
        { name: "Cursor · VS Code", text: "MCP sozlamalariga qo‘shing:", code: codeJson },
      ],
      securityEyebrow: "Xavfsizlik",
      securityTitle: "Nazorat doim sizda.",
      security: [
        { title: "OAuth 2.1 bilan kirish", desc: "Ulanish Staffora sahifasida tasdiqlanadi. Parolingiz AI ilovaga hech qachon berilmaydi." },
        { title: "Faqat ko‘rish rejimi", desc: "Xohlasangiz AI faqat o‘qiydi va hech narsani o‘zgartira olmaydi." },
        { title: "Rol ruxsatlari", desc: "AI faqat siz ko‘ra oladigan ma’lumotni ko‘radi. Filial rahbari — faqat o‘z filialini." },
        { title: "Audit jurnali", desc: "Har bir o‘zgarish «Claude · MCP» kabi belgi bilan yoziladi va faoliyat ro‘yxatida ko‘rinadi." },
        { title: "Bir bosishda uzish", desc: "Istalgan ulanishni panelda darhol bekor qilasiz yoki MCP’ni butunlay o‘chirasiz." },
        { title: "Maxfiy sozlamalar yopiq", desc: "Parollar, kirish sozlamalari va tokenlar AI uchun yopiq." },
      ],
      ctaTitle: "AI’ni bugun ulang.",
      ctaDesc: "Panelga kiring va Sozlamalar → AI ulanishlar bo‘limini oching.",
      ctaButton: "Panelga kirish",
      ctaSecondary: "Savol berish",
    },
  },
  ru: {
    nav: "AI-подключения (MCP)",
    eyebrow: "MCP · AI-подключения",
    title: "Claude и ChatGPT теперь работают со Staffora.",
    desc: "Подключите Staffora к любимому AI-приложению. AI видит данные компании, анализирует их и выполняет действия, которые вы разрешили.",
    chat: {
      window: "AI-приложение · Staffora подключена",
      q1: "В каком филиале сегодня больше всего опозданий?",
      tool1: "Сводка посещаемости",
      a1: "В филиале Чиланзар опоздали 4 человека — в среднем на 12 минут.",
      head: ["Филиал", "Опоздали", "Среднее"],
      rows: [["Чиланзар", "4", "12 мин"], ["Юнусабад", "2", "7 мин"], ["Сергели", "1", "5 мин"]],
      q2: "Назначь филиалу Юнусабад график 09:00–18:00.",
      tool2: "Назначение графика",
      a2: "Готово. Изменение записано в журнал аудита с пометкой «Claude · MCP».",
      tags: { read: "Просмотр", write: "Изменение" },
    },
    stepsTitle: "Подключение в три шага",
    steps: [
      { title: "Скопируйте ссылку", desc: "В панели откройте Настройки → AI-подключения и скопируйте адрес сервера." },
      { title: "Добавьте в AI", desc: "В Claude или ChatGPT добавьте новый коннектор и вставьте адрес." },
      { title: "Разрешите доступ", desc: "Войдите в Staffora и выберите «Полный доступ» или «Только просмотр»." },
    ],
    clientsLabel: "Работает с",
    clientsMore: "и другими приложениями с поддержкой MCP",
    more: "Подробнее о MCP",
    page: {
      title: "Ваш AI теперь работает в Staffora",
      desc: "Через MCP приложения Claude, ChatGPT, Cursor и другие безопасно подключаются к панели Staffora: отвечают на вопросы, готовят отчёты и вносят нужные изменения.",
      capsEyebrow: "Что умеет",
      capsTitle: "Спросите обычными словами — AI сделает в панели.",
      caps: [
        { title: "Вопросы и анализ", desc: "Посещаемость, опоздания, зарплата, отпуска и отчёты — простыми словами.", tone: "read" },
        { title: "База сотрудников", desc: "Поиск сотрудника, профиль, должность, филиал и статус на сегодня.", tone: "read" },
        { title: "Правка посещаемости", desc: "Ввод и исправление прихода и ухода — с причиной и в аудите.", tone: "write" },
        { title: "Зарплата", desc: "Установка ставки, просмотр и анализ авансов и бонусов.", tone: "write" },
        { title: "Графики и отпуска", desc: "Создание и назначение графиков, рассмотрение заявок на отпуск.", tone: "write" },
        { title: "Вся панель", desc: "При необходимости AI выполняет и другие действия через API панели — в рамках вашей роли.", tone: "write" },
      ],
      connectEyebrow: "Подключение",
      connectTitle: "Одна ссылка — любое AI-приложение.",
      connectDesc: "Добавьте этот адрес в AI-приложение. Вход подтверждается на странице Staffora, пароль AI не передаётся.",
      urlLabel: "Адрес сервера",
      copy: "Копировать",
      copied: "Скопировано",
      guides: [
        { name: "Claude", text: "Settings → Connectors → Add custom connector. Вставьте адрес и нажмите Connect." },
        { name: "ChatGPT", text: "В Settings → Apps & Connectors → Advanced включите Developer mode, затем добавьте адрес через Create." },
        { name: "Claude Code", text: "Одна команда в терминале:", code: codeCli },
        { name: "Cursor · VS Code", text: "Добавьте в настройки MCP:", code: codeJson },
      ],
      securityEyebrow: "Безопасность",
      securityTitle: "Контроль всегда у вас.",
      security: [
        { title: "Вход через OAuth 2.1", desc: "Подключение подтверждается на странице Staffora. Ваш пароль никогда не передаётся AI." },
        { title: "Режим «только просмотр»", desc: "При желании AI только читает данные и ничего не меняет." },
        { title: "Права по ролям", desc: "AI видит только то, что видите вы. Руководитель филиала — только свой филиал." },
        { title: "Журнал аудита", desc: "Каждое изменение записывается с пометкой вроде «Claude · MCP» и видно в журнале." },
        { title: "Отключение в один клик", desc: "Любое подключение можно сразу отозвать или полностью выключить MCP." },
        { title: "Секреты закрыты", desc: "Пароли, настройки входа и токены недоступны для AI." },
      ],
      ctaTitle: "Подключите AI сегодня.",
      ctaDesc: "Войдите в панель и откройте Настройки → AI-подключения.",
      ctaButton: "Войти в панель",
      ctaSecondary: "Задать вопрос",
    },
  },
  en: {
    nav: "AI connections (MCP)",
    eyebrow: "MCP · AI connections",
    title: "Claude and ChatGPT now work with Staffora.",
    desc: "Connect Staffora to your favorite AI app. It reads your company data, analyzes it and carries out the actions you allow.",
    chat: {
      window: "AI app · Staffora connected",
      q1: "Which branch has the most late arrivals today?",
      tool1: "Attendance summary",
      a1: "Chilonzor branch had 4 late arrivals — 12 minutes on average.",
      head: ["Branch", "Late", "Average"],
      rows: [["Chilonzor", "4", "12 min"], ["Yunusobod", "2", "7 min"], ["Sergeli", "1", "5 min"]],
      q2: "Assign the 09:00–18:00 schedule to Yunusobod branch.",
      tool2: "Assign schedule",
      a2: "Done. The change is in the audit log, marked “Claude · MCP”.",
      tags: { read: "Read", write: "Change" },
    },
    stepsTitle: "Connected in three steps",
    steps: [
      { title: "Copy the link", desc: "In the panel, open Settings → AI connections and copy the server address." },
      { title: "Add it to your AI", desc: "In Claude or ChatGPT, add a new connector and paste the address." },
      { title: "Grant access", desc: "Sign in with Staffora and choose “Full access” or “Read only”." },
    ],
    clientsLabel: "Works with",
    clientsMore: "and other apps that support MCP",
    more: "Learn more about MCP",
    page: {
      title: "Your AI now works inside Staffora",
      desc: "With MCP, apps like Claude, ChatGPT and Cursor connect securely to your Staffora panel: they answer questions, build reports and make the changes you need.",
      capsEyebrow: "What it can do",
      capsTitle: "Ask in plain words — the AI does it in the panel.",
      caps: [
        { title: "Questions and analysis", desc: "Attendance, late arrivals, payroll, leave and reports — in plain language.", tone: "read" },
        { title: "Employee directory", desc: "Find people, see profiles, positions, branches and today’s status.", tone: "read" },
        { title: "Attendance fixes", desc: "Record or correct check-in and check-out times — with a reason, audited.", tone: "write" },
        { title: "Payroll", desc: "Set pay rates and review advances and bonuses.", tone: "write" },
        { title: "Schedules and leave", desc: "Create and assign work schedules, review leave requests.", tone: "write" },
        { title: "The whole panel", desc: "When needed, the AI uses the panel API for other actions — within your role’s permissions.", tone: "write" },
      ],
      connectEyebrow: "Connect",
      connectTitle: "One link — any AI app.",
      connectDesc: "Add this address to your AI app. Sign-in is confirmed on a Staffora page; your password is never shared with the AI.",
      urlLabel: "Server address",
      copy: "Copy",
      copied: "Copied",
      guides: [
        { name: "Claude", text: "Settings → Connectors → Add custom connector. Paste the address and click Connect." },
        { name: "ChatGPT", text: "In Settings → Apps & Connectors → Advanced, turn on Developer mode, then add the address with Create." },
        { name: "Claude Code", text: "One terminal command:", code: codeCli },
        { name: "Cursor · VS Code", text: "Add to your MCP settings:", code: codeJson },
      ],
      securityEyebrow: "Security",
      securityTitle: "You stay in control.",
      security: [
        { title: "OAuth 2.1 sign-in", desc: "Every connection is approved on a Staffora page. Your password is never given to the AI app." },
        { title: "Read-only mode", desc: "If you prefer, the AI can only read and never change anything." },
        { title: "Role permissions", desc: "The AI sees only what you can see. A branch manager sees only their branch." },
        { title: "Audit log", desc: "Every change is recorded with a label like “Claude · MCP” and shows in the activity list." },
        { title: "Disconnect in one click", desc: "Revoke any connection instantly, or turn MCP off entirely." },
        { title: "Secrets stay closed", desc: "Passwords, sign-in settings and tokens are off limits to the AI." },
      ],
      ctaTitle: "Connect your AI today.",
      ctaDesc: "Sign in and open Settings → AI connections.",
      ctaButton: "Sign in to the panel",
      ctaSecondary: "Ask a question",
    },
  },
};
