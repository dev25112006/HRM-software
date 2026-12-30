// Download the build that GitHub Actions made for one commit, and prove that it
// came from this repository's own checks. Called by deploy.sh on the server.
//   node fetch-build.mjs <repo-url> <branch> <commit> <run-id> <output>  (token on stdin)
import { createHash } from 'node:crypto';
import { createWriteStream, readFileSync } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const WORKFLOW = '.github/workflows/ci.yml';
const MAX_BYTES = 1024 ** 3;

const [repoUrl, branch, commit, runId, output] = process.argv.slice(2);
const token = readFileSync(0, 'utf8').trim();
const api = process.env.HRM_GITHUB_API ?? 'https://api.github.com';

const fail = (message) => {
  console.error(`Deploy failed: ${message}`);
  process.exit(1);
};
const check = (ok, message) => ok || fail(message);

const repo = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(repoUrl)?.[1];
check(repo, 'the server does not follow a GitHub repository.');
check(/^\d+$/.test(runId) && token, 'GitHub did not send its build number and access token.');

const get = async (path) => {
  const response = await fetch(`${api}/repos/${repo}/${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'hrm-vps-deploy',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(15 * 60_000),
  });
  check(response.ok, `GitHub answered ${response.status} for the build.`);
  return response;
};
const sameRepo = (value) => value?.full_name?.toLowerCase() === repo.toLowerCase();

try {
  // A pull request, also one from a fork, can upload files too. Accept only a
  // run of our own workflow, on our own branch, for exactly this commit.
  const run = await (await get(`actions/runs/${runId}`)).json();
  check(
    run.head_sha === commit && run.head_branch === branch && run.path === WORKFLOW
      && ['push', 'workflow_dispatch'].includes(run.event)
      && sameRepo(run.repository) && sameRepo(run.head_repository),
    'the build does not come from the checks of this commit.',
  );

  const name = `hrm-build-${commit}.tar.gz`;
  const list = await (await get(`actions/runs/${runId}/artifacts?per_page=100`)).json();
  const build = list.artifacts.find((item) => item.name === name && !item.expired);
  check(build, 'GitHub has no build for this commit. Run the workflow again.');
  check(build.size_in_bytes <= MAX_BYTES, 'the build is larger than 1 GB.');
  const expected = /^sha256:([0-9a-f]{64})$/.exec(build.digest ?? '')?.[1];
  check(expected, 'GitHub gave no checksum for the build.');

  // fetch drops the token when GitHub redirects to its storage service.
  const response = await get(`actions/artifacts/${build.id}/zip`);
  const hash = createHash('sha256');
  let size = 0;
  await pipeline(
    Readable.fromWeb(response.body),
    new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length;
        hash.update(chunk);
        done(size > MAX_BYTES ? new Error('the build is larger than 1 GB') : null, chunk);
      },
    }),
    createWriteStream(output, { mode: 0o600 }),
  );
  check(hash.digest('hex') === expected, 'the build does not match its checksum.');
  console.log(`Downloaded and verified ${Math.round(size / 1024 ** 2)} MB`);
} catch (error) {
  fail(`could not download the build (${error.cause?.code ?? error.message}).`);
}
