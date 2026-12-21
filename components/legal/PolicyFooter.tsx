import Link from "next/link";
import { ADDRESS, whatsappLink } from "@retro/core/contact";
import { RELATED_POLICIES } from "@retro/core/legal";

export const POLICY_LINKS = RELATED_POLICIES.map((p) => ({ href: `/${p.slug}`, label: p.label }));

/** Company contact block plus cross-links to the other booking policies. */
export function PolicyFooter({ current }: { current: string }) {
  return (
    <>
      <h2>Related policies</h2>
      <ul>
        {POLICY_LINKS.filter((l) => l.href !== current).map((l) => (
          <li key={l.href}>
            <Link href={l.href}>{l.label}</Link>
          </li>
        ))}
      </ul>
      <h2>Company contact details</h2>
      <p>
        {ADDRESS}
        <br />
        Tel: <a href="tel:+919804786498">+91 98047 86498</a>
        <br />
        WhatsApp: <a href={whatsappLink()}>+91 62908 55027</a>
        <br />
        Email: <a href="mailto:info@retroholidays.in">info@retroholidays.in</a>
        <br />
        Website: <a href="https://www.retroholidays.in">www.retroholidays.in</a>
      </p>
    </>
  );
}
