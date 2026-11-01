// Public, server-rendered pages: /privacy, /terms (incl. community guidelines), /support.
// Linked from the app footer and used as the App Store privacy-policy / support URLs. Plain HTML + CSS, no scripts.
const CONTACT = 'alex.tuners@gmail.com';
const TERMS_VERSION = '2026-10-30';
const UPDATED = 'October 30, 2026';
const mail = (subject) => `<a href="mailto:${CONTACT}${subject ? '?subject=' + encodeURIComponent(subject) : ''}">${CONTACT}</a>`;

function layout({ title, description, active, body }) {
  const nav = [['/privacy', 'Privacy'], ['/terms', 'Terms'], ['/support', 'Support']]
    .map(([href, label]) => `<a href="${href}"${active === href ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · CoffeeBuds</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#F7F4EE">
<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/legal.css">
</head>
<body class="legal-page">
<header class="legal-top"><a class="brand" href="/"><img src="/icons/mark-64.png" alt="" width="22" height="22">CoffeeBuds</a><a class="legal-back" href="/">Open CoffeeBuds</a></header>
<main class="legal">
${body}
</main>
<footer class="sitefoot"><nav class="legal-links" aria-label="Legal">${nav}</nav><p class="foot small">made with espresso ☕</p></footer>
</body>
</html>`;
}

const privacy = () => layout({ title: 'Privacy Policy', active: '/privacy',
  description: 'What CoffeeBuds collects, why, who it is shared with, and how to delete your account.',
  body: `<p class="eyebrow">Privacy Policy</p>
<h1>Your data, <em>kept small.</em></h1>
<p class="muted">Last updated ${UPDATED}. Applies to coffeebuds.org and the CoffeeBuds iOS app.</p>
<p>CoffeeBuds helps neighbors meet at coffee shops to learn from and teach each other. We collect only what the service needs to work. We don't sell your data, don't show ads, and don't track you across other apps or websites.</p>

<h2>What we collect</h2>
<ul>
<li><b>Account details:</b> your email address, your name, and your password (stored only as a salted bcrypt hash; we never see it).</li>
<li><b>Profile:</b> an optional profile photo, the topics you want to learn or can teach, and your match distance.</li>
<li><b>Approximate location:</b> your 5-digit ZIP code and the approximate center point of that ZIP code area (rounded to about 1 km / 0.6 mi), used only to match you with meetups nearby. We never ask for your street address, never use your device's GPS, and never track your location in the background.</li>
<li><b>Meetups:</b> invites you create (topic, coffee shop, time, note, group size), who was invited, and RSVPs.</li>
<li><b>Photos and captions</b> you post to the photo wall. Photos are re-encoded on upload, which removes hidden metadata such as GPS coordinates.</li>
<li><b>Safety records:</b> people you block and reports you send or that are made about your content.</li>
<li><b>Notifications</b> about invites and RSVPs, and, in the iOS app only if you allow it, a push-notification device token.</li>
<li><b>Sign-in cookies:</b> one cookie keeps you logged in. There are no advertising or analytics cookies.</li>
<li><b>Basic usage counts:</b> daily page-view and sign-up counts. Visitors are counted with a hash that changes every day and can't be traced back to you. We don't store IP addresses for analytics.</li>
<li><b>Server logs:</b> our host keeps short-lived technical logs (such as IP address and request time) for security and rate limiting.</li>
</ul>

<h2>How we use it</h2>
<ul>
<li>To run your account and show your name, photo and topics to other members you're matched with.</li>
<li>To match invites with members whose topics and distance fit, and to send you notifications about them.</li>
<li>To keep the community safe: to review reports, remove content and suspend accounts that break the <a href="/terms#guidelines">Community Guidelines</a>.</li>
<li>To keep the service secure and working (preventing abuse, rate limiting and fixing bugs).</li>
</ul>
<p>We don't use your data for advertising, profiling or automated decisions with legal effects, and we don't sell or rent it to anyone.</p>

<h2>What other members see</h2>
<p>Members see your name, profile photo, topics, the meetups you host or join, and the photos you post. Your email address, password and ZIP code are never shown. Distances are shown as rounded miles.</p>

<h2>Service providers</h2>
<p>We use a few providers to run CoffeeBuds. They process data only on our behalf:</p>
<ul>
<li><b>Render</b> (app hosting) and <b>Neon</b> (database), in the United States.</li>
<li><b>OpenStreetMap</b> services for maps, place search and coffee-shop lookup. Map tiles load from OpenStreetMap's servers, which receive your IP address. Place searches go through our server.</li>
<li><b>Google Fonts</b> and <b>unpkg</b> deliver fonts and the map library, and receive your IP address when you load the site.</li>
<li><b>Apple Push Notification service</b>, only if you turn on notifications in the iOS app.</li>
</ul>
<p>We may disclose information if the law requires it, or to protect someone's safety.</p>

<h2>How long we keep it</h2>
<p>We keep your data while your account exists. Sign-in sessions expire after 14 days of inactivity. When you delete your account, your data is permanently deleted right away (see below). Backups held by our database provider roll over within a few days.</p>

<h2 id="delete">Deleting your account</h2>
<p>You can delete your account at any time in the app: <b>Profile → Delete account</b>. Confirm with your password, and we permanently delete your profile, photo, topics, the meetups you host (and their RSVPs), your posts and photos, notifications, blocks, reports, push tokens and every sign-in session. Notifications other hosts got about your RSVPs are anonymized. This can't be undone.</p>
<p>If you can't sign in, email ${mail('Delete my CoffeeBuds account')} from the address on your account, and we'll delete it within 30 days.</p>

<h2>Your choices and rights</h2>
<p>You can view and edit your profile, topics and location in the app, delete your own posts, block people, and turn notifications off in your device settings. Depending on where you live (for example under the GDPR or CCPA), you may have rights to access, correct, export or delete your data. Email us to use them. We won't treat you differently for using them.</p>

<h2>Children</h2>
<p>CoffeeBuds is for adults aged 18 and over. We don't knowingly collect data from anyone under 18. If you think a minor has an account, contact us and we'll delete it.</p>

<h2>Security</h2>
<p>Traffic is encrypted with HTTPS. Passwords are hashed, cookies are HttpOnly and Secure, and access to moderation tools is limited to the administrator. No system is perfectly secure, but we work to protect your data and will notify you as required by law if a breach affects it.</p>

<h2>Changes</h2>
<p>If we change this policy, we'll update the date above and, for significant changes, tell you in the app.</p>

<h2>Contact</h2>
<p>Questions or requests: ${mail('Privacy question')}.</p>` });

const terms = () => layout({ title: 'Terms of Use & Community Guidelines', active: '/terms',
  description: 'The rules for using CoffeeBuds, including zero tolerance for objectionable content and abusive users.',
  body: `<p class="eyebrow">Terms of Use</p>
<h1>Good coffee, <em>good conduct.</em></h1>
<p class="muted">Last updated ${UPDATED} (version ${TERMS_VERSION}).</p>
<p>These Terms are an agreement between you and CoffeeBuds. By creating an account or using coffeebuds.org or the CoffeeBuds app, you agree to them, to the Community Guidelines below and to our <a href="/privacy">Privacy Policy</a>. If you don't agree, please don't use CoffeeBuds.</p>

<h2>1. Who can use CoffeeBuds</h2>
<p>You must be at least 18 and able to form a binding contract. Use your real name and keep one account per person. You're responsible for keeping your password safe and for everything done through your account.</p>

<h2>2. What CoffeeBuds is</h2>
<p>CoffeeBuds is a place to arrange small, public, in-person meetups at coffee shops to swap skills. It is a professional, friendly meetup service. It is not a dating service, and it may not be used for dating, romantic or sexual solicitation, or commercial selling.</p>

<h2 id="guidelines">3. Community Guidelines: zero tolerance</h2>
<p><b>CoffeeBuds has zero tolerance for objectionable content and abusive users.</b> You agree not to post, send or do any of the following, in the app or at a meetup:</p>
<ul>
<li>Harassment, bullying, threats, intimidation or stalking, including continuing to contact someone who has blocked you.</li>
<li>Hate speech or discrimination based on race, ethnicity, national origin, religion, sex, gender identity, sexual orientation, disability, age or any other protected characteristic.</li>
<li>Sexual or sexually suggestive content, nudity, or unwanted advances.</li>
<li>Violent or graphic content, or encouraging self-harm, violence or illegal activity.</li>
<li>Spam, scams, multi-level marketing, sales pitches or soliciting money.</li>
<li>Impersonation, fake profiles, or photos of other people posted without their consent.</li>
<li>Sharing someone else's private information.</li>
<li>Content that infringes someone else's copyright, trademark or other rights.</li>
<li>Anything involving minors in an unsafe or sexual way. We report such content to the authorities.</li>
<li>Attempts to hack, scrape, overload or get around the safety features of the service.</li>
</ul>
<p>Meet only in the public coffee shop named on the invite, keep it professional, and respect people's time and boundaries.</p>

<h2>4. Reporting, blocking and enforcement</h2>
<p>Every profile, meetup, post and photo has a <b>Report</b> option, and you can <b>Block</b> any member. Blocking hides their content and meetups from you and stops them from contacting or inviting you. We review reports promptly, and within 24 hours. When content breaks these rules, we remove it and suspend or permanently ban the user who posted it, without notice where appropriate. We may also involve the police where someone's safety is at risk. If you are in immediate danger, call your local emergency number first.</p>

<h2>5. Your content</h2>
<p>You keep ownership of the photos and text you post. You give CoffeeBuds a non-exclusive, royalty-free license to host, store, resize and display that content in the service, for as long as it's on CoffeeBuds. You promise you have the right to post it, and that everyone clearly shown in your photos agreed to it. You can delete your posts at any time, and deleting your account deletes them all.</p>

<h2>6. Meeting in person</h2>
<p>CoffeeBuds doesn't run background checks on members and isn't responsible for anyone's conduct at a meetup. Use common sense: meet in public, tell a friend where you're going, and leave if you feel uncomfortable. Report anyone who makes you feel unsafe.</p>

<h2>7. Ending your account</h2>
<p>You can delete your account at any time in <b>Profile → Delete account</b>. We may suspend or end accounts that break these Terms.</p>

<h2>8. Disclaimers and liability</h2>
<p>CoffeeBuds is provided "as is", without warranties of any kind. To the fullest extent the law allows, CoffeeBuds isn't liable for indirect or consequential damages, or for any loss arising from meetups or from other members' content or conduct. Nothing in these Terms limits rights you have under consumer-protection laws that can't be waived.</p>

<h2>9. Apple</h2>
<p>If you use the iOS app, these Terms are between you and CoffeeBuds, not Apple. Apple has no responsibility for the app or its content, no obligation to provide support, and no liability for claims about it. Apple and its subsidiaries are third-party beneficiaries of these Terms and may enforce them against you.</p>

<h2>10. Changes</h2>
<p>We may update these Terms. If we make significant changes, we'll tell you in the app, and if you keep using CoffeeBuds, you accept the new Terms.</p>

<h2>Contact</h2>
<p>${mail('CoffeeBuds Terms')}</p>` });

const faq = [
  ['What is CoffeeBuds?', 'A way to swap skills with locals over coffee. Add what you want to learn and what you can teach, then create a meetup at a nearby coffee shop. CoffeeBuds invites members whose topics match. It is for professional, friendly meetups, not dating.'],
  ['How does matching work?', 'When you create a meetup, members who want to learn what you teach (or who teach what you want to learn), and who live within both your chosen radius and their own match distance, get an invite. They can accept or decline. Groups stay small (2 to 6 people).'],
  ['Is my location private?', 'Yes. We only ask for your ZIP code — never your street address. We match using the approximate center of your ZIP code area, and other members only see rounded distances. You can change your ZIP code at any time in Profile.'],
  ['How do I block or report someone?', 'Open the member\'s profile (tap their name or photo), a meetup they host, or one of their posts, and choose Block or Report. Blocking hides their content and stops them from contacting you. Every report is reviewed within 24 hours.'],
  ['How do I delete my account?', 'Go to Profile → Delete account and confirm with your password. Everything is permanently deleted right away. If you can\'t sign in, email us from your account address.'],
  ['Why am I signed out when I close the browser?', 'On the website you stay signed in only while the tab is open, unless you tick "Keep me signed in". The iOS app and the installed home-screen app keep you signed in.'],
  ['How do I turn notifications on or off?', 'In the iOS app, CoffeeBuds asks once after you sign in. You can change it at any time in iOS Settings → Notifications → CoffeeBuds. You can also see every notification under the bell icon in the app.'],
  ['I forgot my password.', 'Email us from the address on your account and we\'ll help you get back in.'],
];
const support = () => layout({ title: 'Support', active: '/support',
  description: 'Help with CoffeeBuds: FAQ, safety, account deletion and how to contact us.',
  body: `<p class="eyebrow">Support</p>
<h1>How can we <em>help?</em></h1>
<p>Email ${mail('CoffeeBuds support')} and a real person will reply, usually within one business day. For safety issues, use <b>Report</b> in the app as well, so we can act quickly.</p>
<div class="legal-cards">
  <a class="legal-card" href="mailto:${CONTACT}?subject=${encodeURIComponent('CoffeeBuds support')}"><b>Contact us</b><span>${CONTACT}</span></a>
  <a class="legal-card" href="mailto:${CONTACT}?subject=${encodeURIComponent('Safety report')}"><b>Report a safety issue</b><span>Reviewed within 24 hours</span></a>
  <a class="legal-card" href="/privacy#delete"><b>Delete your account</b><span>Profile → Delete account</span></a>
</div>
<h2>Frequently asked questions</h2>
<div class="faq">${faq.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('\n')}</div>
<h2>Staying safe</h2>
<ul>
<li>Meet only at the public coffee shop on the invite.</li>
<li>Keep it professional. CoffeeBuds is not for dating.</li>
<li>If anyone makes you uncomfortable, leave, then block and report them. In an emergency, call your local emergency number first.</li>
</ul>
<p class="muted small">See also the <a href="/terms">Terms of Use &amp; Community Guidelines</a> and the <a href="/privacy">Privacy Policy</a>.</p>` });

module.exports = { TERMS_VERSION, CONTACT, routes: { '/privacy': privacy, '/terms': terms, '/support': support } };
