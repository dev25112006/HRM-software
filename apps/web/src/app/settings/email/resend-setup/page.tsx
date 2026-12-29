import Link from 'next/link';

export default function ResendDomainSetupPage() {
  return <main className="mx-auto max-w-3xl space-y-5 p-6 sm:p-10">
    <Link href="/settings/email" className="text-sm text-muted-foreground underline">Back to email settings</Link>
    <h1 className="text-2xl font-bold">Verify a sender domain with Resend</h1>
    <p>Resend does not allow arbitrary Gmail addresses as senders. Use an address on a domain your organization controls and verifies in its Resend account.</p>
    <ol className="list-decimal space-y-3 pl-5">
      <li>Add the organization’s sending domain in Resend → Domains. A sending subdomain (for example, <code>mail.example.com</code>) can keep transactional email separate from other mail.</li>
      <li>Open that domain’s DNS instructions in Resend. Add the exact records Resend displays at your DNS host: its sending SPF record (shown as TXT and/or MX records) and DKIM record (usually CNAME). Record names, values, and return-path hosts are account-specific; copy them exactly and avoid creating conflicting duplicate SPF records.</li>
      <li>Wait for Resend to verify the sending capability. Use a sender address at the verified domain, such as <code>people@your-domain</code>, in Email Settings.</li>
      <li>Publish DMARC at <code>_dmarc.your-domain</code> as a TXT record. A monitoring policy can start with <code>v=DMARC1; p=none</code>. Add an <code>rua=mailto:…</code> reporting destination only if your organization controls that mailbox. Review reports before moving to quarantine or reject.</li>
    </ol>
    <p>Do not copy DNS values from another Resend account or use example values. The DNS hostnames and tokens must come from your Resend domain details. Verify status there, then use <strong>Verify Resend</strong> in Email Settings.</p>
    <p><a className="underline" href="https://resend.com/docs/dashboard/domains/introduction" target="_blank" rel="noreferrer">Resend domain setup</a> · <a className="underline" href="https://resend.com/docs/knowledge-base/how-do-i-set-up-dmarc" target="_blank" rel="noreferrer">Resend DMARC guidance</a></p>
  </main>;
}
