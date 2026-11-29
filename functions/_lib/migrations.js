// Code-side fixes for content stored in KV. A doc saved to KV keeps winning
// over `content.seed.json`, so a copy fix made in code reaches the live page
// only through this table — until the next /admin Save persists the fixed
// text, after which the entry is dead and gets removed.
//
// On 2026-11-09 (v1.0.1) the home and about docs were saved with every earlier
// swap and read-time migration applied (`migration: 31` in the doc), and those
// swaps and migrations were removed. On 2026-11-25 (v4.0.1) the home doc was
// saved again through /admin (rev 34) with the entries of v1.5.0, v2.0.0 and
// v2.2.1 and the seed fill of v2.2.3 applied, and both tables were emptied
// again (the about doc went with v4.0.0). Their history is in git.
//
// Rules for a new entry: a pure string (or /g regex) swap, idempotent — a
// second pass must change nothing, so anchor a whole-field swap with ^…$ when
// the new text contains the old one — and check it against the live KV doc
// (`npx wrangler kv key get … --remote`), not a screenshot: owner text holds
// NBSPs. A change to a doc's shape needs a read-time migration instead.
//
// No imports on purpose: Node tests load this file directly.

// v4.9.2 (owner, 2026-11-27): the reply time is 7 working days, not 10 (home
// «Связаться», /consulting), and the home contact note drops «или e-com». Regexes,
// so a no-break space or hyphen the owner's text may hold still matches; each
// swap is idempotent (its result no longer matches). Remove the entries once a
// Save of home and consulting has stored the new text.
const STALE = [
  [/(?<![\d])10([ \u00a0])рабочих дней/g, '7$1рабочих дней'],
  [/(?<![\d])10([ \u00a0])business days/g, '7$1business days'],
  [/на продукт([ \u00a0])или e[-\u2011]com или хотите/g, 'на продукт$1или хотите'],
  [/on a product or e[-\u2011]com, or want/g, 'on a product, or want'],
  // v4.10.1 (owner, 2026-11-27): TofsDevOps' card opens with what it is and for whom, not
  // «Сам себе DevOps в Telegram» — the card's «Telegram-бот» label says the rest. The RU text
  // is the bot README's new lead (sync-products.mjs reads it); the EN one its repo description.
  [/Сам[ \u00a0]себе[ \u00a0]DevOps[ \u00a0]в[ \u00a0]Telegram\./g, 'Мониторинг сайтов для тех, кто не знает, что такое DNS и ошибка 502.'],
  [/Your personal DevOps in Telegram\./g, 'Website monitoring for people who have never heard of DNS or a 502.'],
  // v4.10.3 (owner, 2026-11-27): the homepage pass. «Сервисы», not «инструменты» (the hero,
  // /collaborate); the follows stat counts follows, not people; «years in tech»; the current role
  // says what he builds; the two superlatives nobody could check now name a source and say what
  // it says (Korzinka: the EBRD's «Uzbekistan's leading food retailer»; Skyeng: third by revenue in
  // Smart Ranking 2025); no «(ATH)»; the bullets lead with their subject; «Яндекс Услуги» in
  // Russian; the About keeps the channel and Tofs; «публикацию», not «пост»; «Свои проекты»,
  // and the past ventures under them are «Ранние проекты» (the stat counts all eight as projects).
  [/рынках,[ \u00a0]делаю[ \u00a0]инструменты[ \u00a0]про[ \u00a0]приватность/g, 'рынках, разрабатываю open source сервисы'],
  [/make privacy tools/g, 'develop open source services'],
  [/разрабатываю[ \u00a0]open[ \u00a0]source[ \u00a0]инструменты/g, 'разрабатываю open source сервисы'],
  [/build open source tools/g, 'build open source services'],
  [/^подписчиков$/g, 'подписок'],
  [/^followers$/g, 'follows'],
  [/^yrs in tech$/g, 'years in tech'],
  [/BNPL,[ \u00a0]платежи,[ \u00a0]кредитные[ \u00a0]продукты\.[ \u00a0]Строю[ \u00a0]и[ \u00a0]масштабирую[ \u00a0]продуктовые[ \u00a0]линейки\./g, 'Развиваю BNPL-сервис «Сплит», строю кредитного брокера в приложениях Go и Pro; участвую в оптимизации платёжной инфраструктуры экосистемы в Узбекистане.'],
  [/BNPL, payments, credit products\. Building and scaling product lines\./g, 'Developing the BNPL service Split, building a credit broker in the Go and Pro apps; helping optimise the ecosystem’s payment infrastructure in Uzbekistan.'],
  [/отвечал[ \u00a0]за[ \u00a0]P&L[ \u00a0]в[ \u00a0]крупнейшем[ \u00a0]e[-\u2011]grocery[ \u00a0]Узбекистана\./g, 'отвечал за P&L\u00a0онлайн-супермаркета [ведущей продуктовой сети Узбекистана](https://www.ebrd.com/home/news-and-events/news/2025/ebrd-welcomes-major-investment-in-uzbek-food-retailer-.html).'],
  [/owned the full P&L at Uzbekistan['’]s largest e[-\u2011]grocery\./g, 'owned the full P&L of the online supermarket of [Uzbekistan\'s leading food retailer](https://www.ebrd.com/home/news-and-events/news/2025/ebrd-welcomes-major-investment-in-uzbek-food-retailer-.html).'],
  [/[ \u00a0]\(ATH\)/g, ''],
  [/Мероприятия:[ \u00a0]100\+[ \u00a0]событий[ \u00a0]в[ \u00a0]online[ \u00a0]\/[ \u00a0]offline[ \u00a0]\/[ \u00a0]blended[-\u2011]форматах/g, 'Мероприятия: 100+ событий онлайн, офлайн и в смешанном формате'],
  [/Events: 100\+ online \/ offline \/ blended[-\u2011]format sessions/g, 'Events: 100+ sessions online, offline and blended'],
  [/Сертификация[ \u00a0]Apple[ \u00a0]Expert:[ \u00a0]92%[ \u00a0]подопечных[ \u00a0]получили[ \u00a0]международный[ \u00a0]сертификат/g, 'Apple Expert: международный сертификат получили 92% подопечных'],
  [/Apple Expert Certification: 92% of trainees obtained the international certificate/g, 'Apple Expert: 92% of trainees earned the international certificate'],
  [/в[ \u00a0]\*\*Yandex[ \u00a0]Uslugi\*\*/g, 'в **Яндекс Услугах**'],
  [/\[Yandex[ \u00a0]Uslugi\]\(/g, '[Яндекс Услуги]('],
  [/Крупнейшая[ \u00a0]EdTech[-\u2011]компания[ \u00a0]Восточной[ \u00a0]Европы\./g, '[Одна из трёх крупнейших EdTech-компаний России](https://skillbox.ru/media/edtech/v-2025-godu-rossiyskiy-edtech-vyros-vsego-na-12/) по выручке.'],
  [/Largest EdTech company in Eastern Europe\./g, '[One of Russia\'s three largest EdTech companies](https://skillbox.ru/media/edtech/v-2025-godu-rossiyskiy-edtech-vyros-vsego-na-12/) by revenue.'],
  [/Активировал[ \u00a0]7[ \u00a0]млн\+[ \u00a0]пользователей/g, 'Активация: 7\u00a0млн+ пользователей'],
  [/Запустил[ \u00a0]продукты,[ \u00a0]которые[ \u00a0]вошли[ \u00a0]в[ \u00a0]топ[-\u2011]3[ \u00a0]каналов[ \u00a0]привлечения[ \u00a0]пользователей[ \u00a0]с[ \u00a0]положительной[ \u00a0]юнит[-\u2011]экономикой/g, 'Каналы привлечения: запустил продукты, вошедшие в топ-3 каналов с положительной юнит-экономикой'],
  [/Activated 7M\+ users/g, 'Activation: 7M+ users'],
  [/Launched products that became top[-\u2011]3 user acquisition channels with positive unit economics/g, 'Acquisition channels: launched products that became top-3 channels with positive unit economics'],
  [/С[ \u00a0]2009[ \u00a0]года[ \u00a0]запустил[^\n]*?открытым[ \u00a0]кодом\.[ \u00a0](?=Веду)/g, ''],
  [/Since 2009 I['’]ve launched[^\n]*?open source\.[ \u00a0](?=I run)/g, ''],
  [/обсудить[ \u00a0]пост\./g, 'обсудить публикацию.'],
  [/discuss a post\./g, 'discuss a publication.'],
  [/^Собственные[ \u00a0]проекты$/g, 'Свои проекты'],
  [/^До[ \u00a0]этого$/g, 'Ранние проекты'],
  [/^Before$/g, 'Earlier projects'],
  [/руководил[ \u00a0]крупнейшим[ \u00a0]e[-\u2011]grocery[ \u00a0]в[ \u00a0]Узбекистане[ \u00a0]в[ \u00a0]\*\*Korzinka\*\*/g, 'руководил онлайн-супермаркетом **Korzinka**, [ведущей продуктовой сети Узбекистана](https://www.ebrd.com/home/news-and-events/news/2025/ebrd-welcomes-major-investment-in-uzbek-food-retailer-.html)'],
  [/3 years leading the largest e[-\u2011]grocery in Uzbekistan at \*\*Korzinka\*\*/g, '3 years leading the online supermarket of **Korzinka**, [Uzbekistan\'s leading food retailer](https://www.ebrd.com/home/news-and-events/news/2025/ebrd-welcomes-major-investment-in-uzbek-food-retailer-.html)'],
  // v4.10.4 (owner, 2026-11-29): the final pass. «Обо мне» opens with what is his own, not a
  // second «запускаю продукты» under the hero; /uses says «сервисы»; three product cards say
  // what the thing is and for whom first (their READMEs lead the same way: sync-products.mjs);
  // the meta descriptions TofsDevOps measured over 170 characters fit.
  [/Запускаю[ \u00a0]цифровые[ \u00a0]продукты[ \u00a0]и[ \u00a0]довожу[ \u00a0]их[ \u00a0]до[ \u00a0]прибыли[ \u00a0]—[ \u00a0]продукт,[ \u00a0]операционку[ \u00a0]и[ \u00a0]юнит[-\u2011]экономику[ \u00a0]собираю[ \u00a0]одновременно\./g, 'Довожу цифровые продукты до прибыли: продукт, операционку и юнит\u2011экономику собираю одновременно.'],
  [/I[ \u00a0]launch[ \u00a0]digital[ \u00a0]products[ \u00a0]and[ \u00a0]take[ \u00a0]them[ \u00a0]to[ \u00a0]profit,[ \u00a0]building[ \u00a0]product,[ \u00a0]operations[ \u00a0]and[ \u00a0]unit[ \u00a0]economics[ \u00a0]at[ \u00a0]the[ \u00a0]same[ \u00a0]time\./g, 'I take digital products to profit, building product, operations and unit economics at the same time.'],
  [/Я[ \u00a0]делаю[ \u00a0]инструменты[ \u00a0]про[ \u00a0]приватность[ \u00a0]и[ \u00a0]не[ \u00a0]могу/g, 'Я делаю сервисы про приватность и не могу'],
  [/I[ \u00a0]build[ \u00a0]privacy[ \u00a0]tools,[ \u00a0]and[ \u00a0]I[ \u00a0]can['’]t/g, 'I build privacy services, and I can’t'],
  [/^Сколько[ \u00a0]у[ \u00a0]вас[ \u00a0]подписчиков[ \u00a0]в[ \u00a0]Telegram,[ \u00a0]YouTube,[ \u00a0]Instagram[ \u00a0]и[ \u00a0]LinkedIn[ \u00a0]—[ \u00a0]одним[ \u00a0]отчётом[ \u00a0]раз[ \u00a0]в[ \u00a0]неделю\.[ \u00a0]Бот[ \u00a0]сразу[ \u00a0]предупредит,[ \u00a0]если[ \u00a0]аккаунт[ \u00a0]пытаются[ \u00a0]угнать[ \u00a0]или[ \u00a0]в[ \u00a0]комментариях[ \u00a0]появилось[ \u00a0]то,[ \u00a0]за[ \u00a0]что[ \u00a0]блокируют[ \u00a0]группу\.[ \u00a0]Пока[ \u00a0]всё[ \u00a0]в[ \u00a0]порядке,[ \u00a0]молчит\.$/g, 'Статистика соцсетей для авторов: подписчики в Telegram, YouTube, Instagram и LinkedIn — одним отчётом раз в неделю. Бот сразу предупредит, если аккаунт пытаются угнать или в комментариях появилось то, за что блокируют группу.'],
  [/^Your[ \u00a0]followers[ \u00a0]on[ \u00a0]Telegram,[ \u00a0]YouTube,[ \u00a0]Instagram[ \u00a0]and[ \u00a0]LinkedIn[ \u00a0]in[ \u00a0]one[ \u00a0]weekly[ \u00a0]report\.[ \u00a0]The[ \u00a0]bot[ \u00a0]warns[ \u00a0]you[ \u00a0]at[ \u00a0]once[ \u00a0]if[ \u00a0]someone[ \u00a0]tries[ \u00a0]to[ \u00a0]take[ \u00a0]over[ \u00a0]an[ \u00a0]account[ \u00a0]or[ \u00a0]a[ \u00a0]comment[ \u00a0]appears[ \u00a0]that[ \u00a0]can[ \u00a0]get[ \u00a0]your[ \u00a0]group[ \u00a0]blocked\.[ \u00a0]It[ \u00a0]stays[ \u00a0]quiet[ \u00a0]while[ \u00a0]all[ \u00a0]is[ \u00a0]well\.$/g, 'Social media stats for creators: your followers on Telegram, YouTube, Instagram and LinkedIn in one weekly report. The bot warns you at once if someone tries to take over an account or a comment appears that can get your group blocked.'],
  [/^Перед[ \u00a0]тем[ \u00a0]как[ \u00a0]выложить[ \u00a0]фото,[ \u00a0]проверьте,[ \u00a0]что[ \u00a0]оно[ \u00a0]о[ \u00a0]вас[ \u00a0]выдаёт:[ \u00a0]место,[ \u00a0]время,[ \u00a0]телефон[ \u00a0]и[ \u00a0]людей[ \u00a0]в[ \u00a0]кадре\.[ \u00a0]Сервис[ \u00a0]сделает[ \u00a0]чистую[ \u00a0]копию,[ \u00a0]а[ \u00a0]файл[ \u00a0]никуда[ \u00a0]не[ \u00a0]загружается\.$/g, 'Проверка фото перед публикацией: что снимок выдаёт о вас — место, время, телефон и людей в кадре. Сервис сделает чистую копию, а файл никуда не загружается.'],
  [/^Before[ \u00a0]you[ \u00a0]post[ \u00a0]a[ \u00a0]photo,[ \u00a0]see[ \u00a0]what[ \u00a0]it[ \u00a0]gives[ \u00a0]away:[ \u00a0]the[ \u00a0]place,[ \u00a0]the[ \u00a0]time,[ \u00a0]your[ \u00a0]phone[ \u00a0]and[ \u00a0]the[ \u00a0]people[ \u00a0]in[ \u00a0]it\.[ \u00a0]The[ \u00a0]app[ \u00a0]makes[ \u00a0]a[ \u00a0]clean[ \u00a0]copy,[ \u00a0]and[ \u00a0]the[ \u00a0]file[ \u00a0]never[ \u00a0]leaves[ \u00a0]your[ \u00a0]device\.$/g, 'A photo check before you post: what a picture gives away — the place, the time, your phone and the people in it. The app makes a clean copy, and the file never leaves your device.'],
  [/^Что[ \u00a0]о[ \u00a0]вас[ \u00a0]узнают,[ \u00a0]пока[ \u00a0]открывается[ \u00a0]сайт:[ \u00a0]шесть[ \u00a0]шагов[ \u00a0]от[ \u00a0]включения[ \u00a0]ноутбука[ \u00a0]до[ \u00a0]загруженной[ \u00a0]страницы[ \u00a0]—[ \u00a0]на[ \u00a0]ваших[ \u00a0]реальных[ \u00a0]данных[ \u00a0]и[ \u00a0]простыми[ \u00a0]словами\.[ \u00a0]И[ \u00a0]что[ \u00a0]сделать[ \u00a0]на[ \u00a0]каждом[ \u00a0]шаге\.$/g, 'Проверка приватности в браузере: что о вас узнают, пока открывается сайт, — шесть шагов от включения ноутбука до загруженной страницы, на ваших реальных данных и простыми словами. И что сделать на каждом шаге.'],
  [/^What[ \u00a0]gets[ \u00a0]learned[ \u00a0]about[ \u00a0]you[ \u00a0]while[ \u00a0]a[ \u00a0]website[ \u00a0]opens:[ \u00a0]six[ \u00a0]steps[ \u00a0]from[ \u00a0]switching[ \u00a0]on[ \u00a0]your[ \u00a0]laptop[ \u00a0]to[ \u00a0]a[ \u00a0]loaded[ \u00a0]page,[ \u00a0]on[ \u00a0]your[ \u00a0]real[ \u00a0]data[ \u00a0]and[ \u00a0]in[ \u00a0]plain[ \u00a0]words[ \u00a0]—[ \u00a0]and[ \u00a0]what[ \u00a0]to[ \u00a0]do[ \u00a0]at[ \u00a0]each[ \u00a0]step\.$/g, 'A browser privacy check: what gets learned about you while a website opens — six steps from switching on your laptop to a loaded page, on your real data and in plain words, and what to do at each step.'],
  [/e[-\u2011]commerce[ \u00a0]and[ \u00a0]retail[ \u00a0]companies[ \u00a0]in[ \u00a0]Central[ \u00a0]Asia/g, 'e-commerce and retail in Central Asia'],
  [/^Семён[ \u00a0]Моргунов[ \u00a0]—[ \u00a0]руководитель[ \u00a0]в[ \u00a0]финтехе,[ \u00a0]автор[ \u00a0]и[ \u00a0]разработчик[ \u00a0]open[ \u00a0]source[ \u00a0]инструментов\.[ \u00a0]Тест[-\u2011]драйвы,[ \u00a0]ранний[ \u00a0]доступ,[ \u00a0]интервью,[ \u00a0]съёмки[ \u00a0]и[ \u00a0]выступления:[ \u00a0]как[ \u00a0]познакомиться[ \u00a0]и[ \u00a0]где[ \u00a0]посмотреть[ \u00a0]материалы\.$/g, 'Семён Моргунов — руководитель в финтехе, автор и разработчик open source сервисов. Тест-драйвы, ранний доступ, интервью, съёмки и выступления: как познакомиться.'],
  [/^Semyon[ \u00a0]Morgunov[ \u00a0]—[ \u00a0]fintech[ \u00a0]leader,[ \u00a0]writer[ \u00a0]and[ \u00a0]open[ \u00a0]source[ \u00a0]developer\.[ \u00a0]Test[ \u00a0]drives,[ \u00a0]early[ \u00a0]access,[ \u00a0]interviews,[ \u00a0]filming[ \u00a0]and[ \u00a0]talks:[ \u00a0]how[ \u00a0]to[ \u00a0]get[ \u00a0]in[ \u00a0]touch[ \u00a0]and[ \u00a0]where[ \u00a0]to[ \u00a0]see[ \u00a0]his[ \u00a0]work\.$/g, 'Semyon Morgunov — fintech leader, writer and open source developer. Test drives, early access, interviews, filming and talks: how to get in touch and see his work.'],
  [/^The[ \u00a0]hardware[ \u00a0]I[ \u00a0]use[ \u00a0]every[ \u00a0]day:[ \u00a0]MacBook[ \u00a0]Pro[ \u00a0]16,[ \u00a0]iPhone[ \u00a0]15[ \u00a0]Pro[ \u00a0]Max,[ \u00a0]Dell[ \u00a0]U3223QE,[ \u00a0]Oura[ \u00a0]Ring,[ \u00a0]and[ \u00a0]more\.[ \u00a0]Only[ \u00a0]the[ \u00a0]stuff[ \u00a0]that[ \u00a0]actually[ \u00a0]gets[ \u00a0]switched[ \u00a0]on\.[ \u00a0]And[ \u00a0]how[ \u00a0]this[ \u00a0]site[ \u00a0]works\.$/g, 'The hardware I use every day: MacBook Pro 16, iPhone 15 Pro Max, Dell U3223QE, Oura Ring and more. Only what actually gets switched on. And how this site works.'],
  [/^Мои[ \u00a0]инструменты[ \u00a0]покажут,[ \u00a0]что[ \u00a0]о[ \u00a0]вас[ \u00a0]видят[ \u00a0]сайты[ \u00a0]и[ \u00a0]что[ \u00a0]выдают[ \u00a0]фотографии\.[ \u00a0]Джентльменский[ \u00a0]набор[ \u00a0]—[ \u00a0]приложения[ \u00a0]с[ \u00a0]открытым[ \u00a0]кодом[ \u00a0]и[ \u00a0]независимым[ \u00a0]аудитом[ \u00a0]безопасности,[ \u00a0]со[ \u00a0]ссылками[ \u00a0]на[ \u00a0]отчёты\.$/g, 'Мои инструменты покажут, что о вас видят сайты и что выдают фото. Джентльменский набор — приложения с открытым кодом и независимым аудитом, со ссылками на отчёты.'],
  [/^My[ \u00a0]tools[ \u00a0]show[ \u00a0]what[ \u00a0]websites[ \u00a0]see[ \u00a0]about[ \u00a0]you[ \u00a0]and[ \u00a0]what[ \u00a0]your[ \u00a0]photos[ \u00a0]give[ \u00a0]away\.[ \u00a0]The[ \u00a0]essential[ \u00a0]kit:[ \u00a0]open[-\u2011]source[ \u00a0]apps[ \u00a0]with[ \u00a0]an[ \u00a0]independent[ \u00a0]security[ \u00a0]audit,[ \u00a0]with[ \u00a0]links[ \u00a0]to[ \u00a0]the[ \u00a0]reports\.$/g, 'My tools show what websites see about you and what your photos give away. The essential kit: open-source apps with an independent audit, with links to the reports.'],
];

export function fixStaleContent(node) {
  if (!STALE.length) return node;
  if (Array.isArray(node)) {
    node.forEach(fixStaleContent);
    return node;
  }
  if (!node || typeof node !== 'object') return node;
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === 'string') {
      const fixed = STALE.reduce((s, [from, to]) => s.replaceAll(from, to), v);
      if (fixed !== v) node[k] = fixed;
    } else fixStaleContent(v);
  }
  return node;
}

// Fields a renderer reads that a KV doc saved before they existed may lack:
// the seed supplies them, only when missing — never over what the owner saved —
// until the next /admin Save stores them with the doc. v2.2.2 moved the
// homepage /privacy link from the template into the products renderer, and
// the home doc in KV (rev 33) had no `sections.products.privacy`: the link
// vanished from the live page until v2.2.3 filled it here. The rev 34 Save
// (v4.0.1) stored it. v4.7.0 filled `stats.2.channels.instagram` (Instagram,
// a new channel of the subscribers stat) until `kv-push.mjs home` stored it
// with the doc (rev 42, 2026-11-27), so the table is empty again. An entry is
// { page: ['a.b.c'] }.
// v4.10.2: «10 лет в IT» links the career (`stats.0.href`, as «8 своих проектов» links the
// projects since v4.6.0); the home doc in KV has no href on its first stat.
export const SEED_FILL = { home: ['stats.0.href'] };

export function fillFromSeed(doc, page, from, table = SEED_FILL) {
  const paths = table[page];
  const src = from && from[page];
  if (!doc || !paths || !src || doc === src) return doc;
  for (const path of paths) {
    const keys = path.split('.');
    const value = keys.reduce((o, k) => (o == null ? undefined : o[k]), src);
    if (value === undefined) continue;
    let node = doc;
    for (const k of keys.slice(0, -1)) {
      if (node[k] == null || typeof node[k] !== 'object') { node = null; break; }
      node = node[k];
    }
    const last = keys[keys.length - 1];
    if (node && node[last] === undefined) node[last] = JSON.parse(JSON.stringify(value));
  }
  return doc;
}
