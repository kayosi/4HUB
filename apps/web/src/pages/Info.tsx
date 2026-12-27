import { Link, useLocation } from 'react-router-dom';
import { useMeta } from '../lib/useMeta';
import { RISK_STATEMENT, supportEmail } from '../lib/site';
import { Alert } from '../components/ui';

/**
 * Legal and contact pages. The text describes what the application actually does; it is a DRAFT for a qualified adviser,
 * and matters only the owner can decide (legal entity, refunds, governing law) are marked as not yet decided.
 */
type Doc = { title: string; summary: string; sections: [string, string][] };
const TBD = 'Not yet decided. This will be completed after legal review.';

const DOCS: Record<string, Doc> = {
  '/terms': { title: 'Terms of Service', summary: 'The rules for using 4Hub Trading Lab.', sections: [
    ['The service', '4Hub Trading Lab offers trade ideas (signals), market charts from TradingView, educational resources, a personal trading journal, the 4HUB AI assistant, community rooms and a marketplace for trading tools. It does not hold your trading funds, place trades or manage money.'],
    ['Your account', 'Keep your password private and give accurate details. You are responsible for activity on your account. Accounts that abuse other members or the service may be muted or suspended.'],
    ['Membership and payment', 'A free account is available. Premium access is bought for a fixed period at the price shown at checkout and does not renew automatically.'],
    ['Content', 'Signals, lessons and AI answers are information for education. They are not instructions to trade. Do not copy or resell paid content.'],
    ['Company details, liability and governing law', TBD],
  ] },
  '/privacy': { title: 'Privacy Policy', summary: 'What 4Hub Trading Lab collects and who receives it.', sections: [
    ['What we store', 'Your email, display name, a one-way hash of your password, your subscription and payment records, what you post, your journal, AI conversations and training requests you send.'],
    ['Who receives information', 'Payments are processed by Safaricom M-Pesa or Paystack. When you use 4HUB AI, your question, any chart screenshot and, for a journal review, your journal notes are sent to Anthropic. Password-reset email is sent through Brevo. The site is hosted on Render. TradingView and YouTube load inside their own frames and apply their own policies.'],
    ['Retention', 'Chart screenshots are not stored. AI conversations are removed after a period without activity, and you can delete them yourself. Other records are kept while your account exists or as the law requires.'],
    ['Your requests', 'You can ask for access to, correction of, or deletion of your information using the contact page.'],
    ['Data controller, legal basis and transfers', TBD],
  ] },
  '/risk': { title: 'Risk Disclosure', summary: 'Understand the risk before you trade.', sections: [
    ['Trading risk', RISK_STATEMENT],
    ['Leverage', 'Leveraged products can lose money quickly, including more than you expect from a small price move. Only risk money you can afford to lose.'],
    ['Signals and track record', 'A signal can be wrong, late or unsuitable for you. The track record reports recorded outcomes; it does not include your costs, spread, slippage or timing, and it does not predict future results.'],
    ['4HUB AI', 'AI answers can be incomplete or mistaken. The assistant has no live market data. Check anything important yourself.'],
    ['Regulation', '4Hub Trading Lab does not claim to be a licensed broker, investment adviser or financial institution.'],
  ] },
  '/refunds': { title: 'Refunds and Cancellation', summary: 'How cancelling and refunds work.', sections: [
    ['Renewal', 'Premium does not renew automatically. You choose whether to buy another period, and time bought early is added to what you have.'],
    ['Cancelling', 'You can cancel from your Billing page. You keep premium access until the end of the period you paid for.'],
    ['When a refund is made', 'If a payment is refunded in full, the access or licence it bought is withdrawn.'],
    ['Who can get a refund, and how soon', TBD],
  ] },
  '/cookies': { title: 'Cookie Policy', summary: 'The small amount of browser storage the site uses.', sections: [
    ['Sign-in cookie', 'One essential cookie keeps you signed in. It cannot be read by page scripts. Signing out ends the session.'],
    ['Browser storage', 'Your browser may remember interface choices, such as a folded menu.'],
    ['Third parties', 'TradingView charts and YouTube videos run in their own frames and may set their own cookies. Videos load only after you press play.'],
    ['Advertising and analytics', 'The application does not include advertising or third-party analytics trackers.'],
  ] },
};

export default function Info() {
  const path = useLocation().pathname;
  const doc = DOCS[path];
  const email = supportEmail();
  useMeta(doc?.title ?? 'Contact and support', doc?.summary ?? 'How to get help with 4Hub Trading Lab.');
  if (!doc) {
    return (
      <div className="container page info-page">
        <h1>Contact and support</h1>
        {email
          ? <p>Email <a href={`mailto:${email}`}>{email}</a>. Include the address on your account, and never send your password or card details.</p>
          : <p>A support email address has not been published yet.</p>}
        <h2>Help yourself</h2>
        <ul>
          <li><Link to="/forgot-password">Reset a forgotten password</Link></li>
          <li><Link to="/billing">Check a payment or cancel a subscription</Link> (sign-in needed)</li>
          <li><Link to="/resources">Ask for training</Link> from the Resources page</li>
          <li><Link to="/#faq">Read common questions</Link></li>
        </ul>
      </div>
    );
  }
  return (
    <article className="container page info-page">
      <h1>{doc.title}</h1>
      <Alert kind="info">Draft awaiting legal review. It is not yet a final legal document.</Alert>
      {doc.sections.map(([h, p]) => <section key={h}><h2>{h}</h2><p>{p}</p></section>)}
      <p><Link to="/contact">Contact and support</Link></p>
    </article>
  );
}
