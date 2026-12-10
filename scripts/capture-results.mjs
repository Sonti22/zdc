import { writeFile } from 'node:fs/promises';

const endpoint = process.env.WALLET_BASE_URL ?? 'http://127.0.0.1:3917/graphql';
const token = process.env.API_TOKEN ?? 'wallet-local-demo-token-change-me';
export const query = `query Wallet($name: String!) {
  user(name: $name) {
    name
    accounts {
      id name currency balance available
      transactions(limit: 100) { createdAt amount }
    }
    monthlyStats { month currency income expense incomeCount expenseCount }
  }
}`;

const results = {};
for (const name of ['Alice', 'Bob', 'Charlie']) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables: { name } }),
  });
  const payload = await response.json();
  if (!response.ok || payload.errors) throw new Error(`Query.user failed for ${name}: ${JSON.stringify(payload.errors)}`);
  results[name] = payload;
}
const output = process.argv[2] ?? 'tests/readme-results.json';
await writeFile(output, `${JSON.stringify(results, null, 2)}\n`);
console.log(`Saved actual Query.user responses for Alice, Bob and Charlie to ${output}`);
