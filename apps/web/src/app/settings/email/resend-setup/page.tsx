import Link from 'next/link';

export default function ResendDomainSetupPage() {
  return <main className="mx-auto max-w-3xl space-y-5 p-6 sm:p-10">
    <Link href="/settings/email" className="text-sm text-muted-foreground underline">Back to email settings</Link>
    <h1 className="text-2xl font-bold">Verify a sender domain with Resend</h1>
    <p>Resend does not allow arbitrary Gmail addresses as senders. Use an address on a domain your organization controls and verifies in its Resend account.</p>
    <ol className="list-decimal space-y-3 pl-5">
      <li>Add the organization&apos;s sending domain in Resend under Domains. A sending subdomain such as <code>mail.example.com</code> can keep transactional email separate.</li>
      <li>Open that domain&apos;s DNS instructions in Resend. Add the exact SPF and DKIM records shown there. Record names and values are account specific; copy them exactly and avoid conflicting duplicate SPF records.</li>
      <li>Wait for Resend to verify the sending capability. Then use a sender address at the verified domain in Email Settings.</li>
      <li>Publish DMARC at <code>_dmarc.your-domain</code> as a TXT record. Start with a monitoring policy such as <code>v=DMARC1; p=none</code>, and add a reporting address only if the organization controls that mailbox.</li>
    </ol>
    <p>Do not copy DNS values from another Resend account or use example values. Verify the status in Resend, then use <strong>Verify Resend</strong> in Email Settings.</p>
    <p><a className="underline" href="https://resend.com/docs/dashboard/domains/introduction" target="_blank" rel="noreferrer">Resend domain setup</a> · <a className="underline" href="https://resend.com/docs/knowledge-base/how-do-i-set-up-dmarc" target="_blank" rel="noreferrer">Resend DMARC guidance</a></p>
  </main>;
}
