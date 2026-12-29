import { redirect } from 'next/navigation';

export default function PoliciesRoute() {
  redirect('/company?section=policies');
}
