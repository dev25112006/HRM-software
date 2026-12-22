import Link from 'next/link';

export default function SenderDomainSetupPage() {
  return <main className="mx-auto max-w-3xl space-y-5 p-6 sm:p-10">
    <Link href="/settings/email" className="text-sm text-muted-foreground underline">Back to email settings</Link>
    <h1 className="text-2xl font-bold">Authenticate the HRM sending domain with Brevo</h1>
    <p>Use the company-owned <code>mail.appmyr.com</code> sending subdomain and sender <code>hrm@mail.appmyr.com</code>. Keep the existing root domain mail-routing and authentication records intact.</p>
    <ol className="list-decimal space-y-3 pl-5">
      <li>Create or use the company&apos;s Brevo account and add <code>mail.appmyr.com</code> under Senders and Domains.</li>
      <li>Copy the exact Brevo code, DKIM, and DMARC record names and values from that account into the DNS zone. Values are account-specific; do not use example values.</li>
      <li>Before changing SPF, inspect the existing record at the exact hostname. Keep the root <code>appmyr.com</code> SPF record and merge provider requirements into a single record only if Brevo requires SPF for the selected sending setup. Do not add a second SPF record.</li>
      <li>Do not change MX records for this sending-domain setup. Configure a real monitored company mailbox separately if it will be used as Reply-To.</li>
      <li>After DNS propagates, save the Brevo API key and sender in Email Settings, run the API/sender/DNS check, then send a controlled test to an explicitly entered mailbox.</li>
    </ol>
    <p>Brevo&apos;s shared-IP domain authentication uses its account-issued DNS instructions. SPF and MX are not required for domain authentication on shared IPs; dedicated-IP setups have separate records. HRM readiness is based on Brevo&apos;s authenticated-domain and sender responses, not merely the presence of an SPF or DMARC string.</p>
    <p><a className="underline" href="https://help.brevo.com/hc/en-us/articles/12163873383186-Authenticate-your-domain-with-Brevo-Brevo-code-DKIM-DMARC" target="_blank" rel="noreferrer">Brevo domain authentication</a> · <a className="underline" href="https://developers.brevo.com/reference/get-domain-configuration" target="_blank" rel="noreferrer">Brevo domain DNS configuration API</a></p>
  </main>;
}
