import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve4 } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';

const databaseUrl = process.env.WALLET_TEST_DATABASE_URL;
const endpoint = process.env.WALLET_BASE_URL ?? 'http://127.0.0.1:3917/graphql';
const token = process.env.API_TOKEN ?? 'wallet-local-demo-token-change-me';
const walletQuery = `query Wallet($name: String!) {
  user(name: $name) {
    id name
    accounts { id name currency balance available }
    monthlyStats { month currency income expense incomeCount expenseCount }
  }
}`;

describe('Wallet integration against two replicas and an isolated database', { skip: !databaseUrl }, () => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const userIds = [];
  let replicas;

  async function graphql(query, variables = {}, url = endpoint, auth = token) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` },
      body: JSON.stringify({ query, variables }),
    });
    const body = await response.json();
    return { ...body, status: response.status, instance: response.headers.get('x-instance-id') };
  }

  async function mutation(name, input, url = endpoint) {
    const inputType = name === 'transfer' ? 'TransferInput' : 'MoneyInput';
    return graphql(`mutation($input: ${inputType}!) { ${name}(input: $input) { id amount } }`, { input }, url);
  }

  function success(response) {
    assert.equal(response.errors, undefined, JSON.stringify(response.errors));
    return response.data;
  }

  async function fixture() {
    const name = `test-${randomUUID()}`;
    const result = await pool.query('INSERT INTO users (name) VALUES ($1) RETURNING id', [name]);
    const userId = result.rows[0].id;
    userIds.push(userId);
    const accounts = [];
    for (const currency of ['USD', 'USD', 'EUR']) {
      const account = await pool.query('INSERT INTO accounts (user_id, currency, name) VALUES ($1, $2, $3) RETURNING id', [userId, currency, `${currency} test`]);
      accounts.push(account.rows[0].id);
    }
    return { name, accounts };
  }

  async function accountState(name) {
    const result = success(await graphql(walletQuery, { name }));
    return result.user.accounts;
  }

  before(async () => {
    const addresses = await resolve4(process.env.WALLET_REPLICA_HOST ?? 'app');
    assert.equal(new Set(addresses).size, 2, 'The test requires exactly two distinct app replicas');
    replicas = addresses.map((address) => `http://${address}:3917/graphql`);
    const results = await Promise.all(replicas.map((url) => graphql('{ user(name: "Alice") { name } }', {}, url)));
    results.forEach(success);
    assert.equal(new Set(results.map((result) => result.instance)).size, 2, 'Both application processes must answer');
    assert.ok(results.every((result) => result.instance));
  });

  after(async () => {
    for (const id of userIds) {
      await pool.query('DELETE FROM transactions WHERE account_from IN (SELECT id FROM accounts WHERE user_id=$1) OR account_to IN (SELECT id FROM accounts WHERE user_id=$1)', [id]);
      await pool.query('DELETE FROM accounts WHERE user_id=$1', [id]);
      await pool.query('DELETE FROM users WHERE id=$1', [id]);
    }
    await pool.end();
  });

  test('seed balances use exact decimals and release captured/failed holds', async () => {
    const expected = {
      Alice: [[101, '5723.68', '5423.68'], [102, '501.23', '301.23'], [103, '972.62', '972.62'], [104, '0.00', '0.00']],
      Bob: [[201, '620.57', '560.57'], [202, '309.40', '309.40'], [203, '150.00', '116.67']],
      Charlie: [[301, '1047.23', '1047.23'], [302, '0.00', '0.00']],
    };
    for (const [name, accounts] of Object.entries(expected)) {
      const actual = await accountState(name);
      assert.deepEqual(actual.map((account) => [Number(account.id), account.balance, account.available]), accounts);
    }
    const lowerCase = await accountState('alice');
    assert.equal(Number(lowerCase[0].id), 401);
    assert.equal(success(await graphql(walletQuery, { name: 'ALICE' })).user, null);
  });

  test('monthly reports group UTC dates by currency, exclude own transfers and retain refunds', async () => {
    const alice = success(await graphql(walletQuery, { name: 'Alice' })).user;
    const find = (user, month, currency) => user.monthlyStats.find((row) => row.month === month && row.currency === currency);
    assert.deepEqual(find(alice, '2026-01', 'USD'), { month: '2026-01', currency: 'USD', income: '2550.40', expense: '265.66', incomeCount: 4, expenseCount: 3 });
    assert.deepEqual(find(alice, '2026-02', 'USD'), { month: '2026-02', currency: 'USD', income: '226.77', expense: '1212.33', incomeCount: 5, expenseCount: 5 });
    assert.deepEqual(find(alice, '2026-03', 'EUR'), { month: '2026-03', currency: 'EUR', income: '20.69', expense: '0.10', incomeCount: 2, expenseCount: 1 });
    const bob = success(await graphql(walletQuery, { name: 'Bob' })).user;
    assert.equal(find(bob, '2026-03', 'USD').expense, '489.18');
    assert.deepEqual(find(bob, '2026-04', 'USD'), { month: '2026-04', currency: 'USD', income: '400.00', expense: '400.00', incomeCount: 1, expenseCount: 1 });
  });

  test('all published seed fields match an independently calculated Decimal fixture', async () => {
    const expected = JSON.parse(await readFile(new URL('./expected-seed.json', import.meta.url), 'utf8'));
    for (const name of ['Alice', 'Bob', 'Charlie']) {
      const actual = success(await graphql(walletQuery, { name })).user;
      const sortMonths = (rows) => rows.toSorted((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency));
      actual.monthlyStats = sortMonths(actual.monthlyStats);
      expected[name].monthlyStats = sortMonths(expected[name].monthlyStats);
      assert.deepEqual(actual, expected[name]);
    }
  });

  test('deposit 0.10 plus 0.20 returns exactly 0.30 and seed sequences allow new inserts', async () => {
    const { name, accounts: [id] } = await fixture();
    success(await mutation('deposit', { accountId: id, amount: '0.10', idempotencyKey: randomUUID() }));
    success(await mutation('deposit', { accountId: id, amount: '0.20', idempotencyKey: randomUUID() }));
    assert.equal((await accountState(name))[0].balance, '0.30');
    assert.ok(id > 1001, 'Account sequence must start after seed IDs');
  });

  test('simultaneous withdrawals on different replicas cannot overspend', async () => {
    const { name, accounts: [id] } = await fixture();
    success(await mutation('deposit', { accountId: id, amount: '100.00', idempotencyKey: randomUUID() }));
    const results = await Promise.all(replicas.map((url) => mutation('withdraw', { accountId: id, amount: '80.00', idempotencyKey: randomUUID() }, url)));
    assert.equal(results.filter((result) => !result.errors).length, 1);
    assert.equal(results.filter((result) => result.errors).length, 1);
    assert.equal(results.find((result) => result.errors).errors[0].extensions.code, 'INSUFFICIENT_FUNDS');
    assert.equal((await accountState(name))[0].available, '20.00');
  });

  test('available holds prevent spending and changes are visible on both replicas', async () => {
    const { name, accounts: [from, to] } = await fixture();
    // Warm both read paths before a write; replica-local cached zeros would fail.
    await Promise.all(replicas.map((url) => graphql(walletQuery, { name }, url)));
    success(await mutation('deposit', { accountId: from, amount: '100.00', idempotencyKey: randomUUID() }, replicas[0]));
    await pool.query("INSERT INTO transactions (account_from, account_to, amount, status, created_at) VALUES ($1,$2,90,'HELD',now())", [from, to]);
    assert.ok((await mutation('withdraw', { accountId: from, amount: '11.00', idempotencyKey: randomUUID() }, replicas[1])).errors);
    success(await mutation('withdraw', { accountId: from, amount: '10.00', idempotencyKey: randomUUID() }, replicas[1]));
    for (const url of replicas) {
      const account = success(await graphql(walletQuery, { name }, url)).user.accounts[0];
      assert.equal(account.balance, '90.00');
      assert.equal(account.available, '0.00');
    }
  });

  test('concurrent retry is idempotent across replicas and altered payload conflicts', async () => {
    const { name, accounts: [id] } = await fixture();
    const input = { accountId: id, amount: '10.00', idempotencyKey: randomUUID() };
    const results = await Promise.all(replicas.map((url) => mutation('deposit', input, url)));
    results.forEach(success);
    assert.equal(results[0].data.deposit.id, results[1].data.deposit.id);
    assert.equal((await accountState(name))[0].balance, '10.00');
    const conflict = await mutation('deposit', { ...input, amount: '11.00' });
    assert.ok(conflict.errors);
    assert.equal(conflict.errors[0].extensions.code, 'IDEMPOTENCY_CONFLICT');
    assert.equal((await accountState(name))[0].balance, '10.00');
  });

  test('transfers commit both sides once and failed transfers leave both sides unchanged', async () => {
    const { name, accounts: [from, to] } = await fixture();
    success(await mutation('deposit', { accountId: from, amount: '50.00', idempotencyKey: randomUUID() }));
    success(await mutation('transfer', { fromAccountId: from, toAccountId: to, amount: '20.00', idempotencyKey: randomUUID() }));
    let accounts = await accountState(name);
    assert.deepEqual(accounts.slice(0, 2).map((account) => account.balance), ['30.00', '20.00']);
    const failed = await mutation('transfer', { fromAccountId: from, toAccountId: to, amount: '40.00', idempotencyKey: randomUUID() });
    assert.ok(failed.errors);
    accounts = await accountState(name);
    assert.deepEqual(accounts.slice(0, 2).map((account) => account.balance), ['30.00', '20.00']);
    const count = await pool.query('SELECT count(*)::integer AS count FROM transactions WHERE account_from=$1 AND account_to=$2', [from, to]);
    assert.equal(count.rows[0].count, 1);
  });

  test('opposite transfers acquire locks consistently and preserve the total', async () => {
    const { name, accounts: [a, b] } = await fixture();
    for (const id of [a, b]) success(await mutation('deposit', { accountId: id, amount: '100.00', idempotencyKey: randomUUID() }));
    const results = await Promise.all([
      mutation('transfer', { fromAccountId: a, toAccountId: b, amount: '25.00', idempotencyKey: randomUUID() }, replicas[0]),
      mutation('transfer', { fromAccountId: b, toAccountId: a, amount: '40.00', idempotencyKey: randomUUID() }, replicas[1]),
    ]);
    results.forEach(success);
    assert.deepEqual((await accountState(name)).slice(0, 2).map((account) => account.balance), ['115.00', '85.00']);
  });

  test('money validation rejects invalid amounts, self/cross-currency transfers and missing accounts', async () => {
    const { accounts: [a, b, eur] } = await fixture();
    for (const amount of ['-1.00', '0', '0.00', 'NaN', '1e2', '0.001', '01.00', ' 1.00']) {
      assert.ok((await mutation('deposit', { accountId: a, amount, idempotencyKey: randomUUID() })).errors, amount);
    }
    for (const to of [a, eur, 2147483647]) {
      assert.ok((await mutation('transfer', { fromAccountId: a, toAccountId: to, amount: '1.00', idempotencyKey: randomUUID() })).errors);
    }
    assert.ok((await mutation('deposit', { accountId: 2147483647, amount: '1.00', idempotencyKey: randomUUID() })).errors);
    assert.ok((await mutation('withdraw', { accountId: b, amount: '1.00', idempotencyKey: randomUUID() })).errors);
  });

  test('database rejects an idempotency key without its request fingerprint', async () => {
    const { accounts: [id] } = await fixture();
    await assert.rejects(
      pool.query("INSERT INTO transactions (account_to, amount, status, created_at, idempotency_key) VALUES ($1,1,'COMPLETED',now(),$2)", [id, randomUUID()]),
      (error) => error.code === '23514',
    );
  });

  test('transactions are bounded and account history includes createdAt and exact amounts', async () => {
    const query = `query { user(name:"Alice") { accounts { id transactions(limit:2) { id amount createdAt status } } } }`;
    const accounts = success(await graphql(query)).user.accounts;
    assert.ok(accounts.every((account) => account.transactions.length <= 2));
    assert.match(accounts[0].transactions[0].amount, /^\d+\.\d{2}$/);
    assert.ok(Date.parse(accounts[0].transactions[0].createdAt));
    const overLimit = await graphql(`query { user(name:"Alice") { accounts { transactions(limit:101) { id } } } }`);
    assert.ok(overLimit.errors);
  });

  test('authentication protects the API', async () => {
    const result = await graphql('{ user(name:"Alice") { name } }', {}, endpoint, 'wrong-token');
    assert.ok(result.errors || result.status === 401 || result.status === 403);
  });

  test('request size and expanded GraphQL fields are bounded', async () => {
    const fields = Array.from({ length: 101 }, (_, index) => `u${index}:user(name:"Alice"){...UserName}`).join(' ');
    const expanded = await graphql(`query { ${fields} } fragment UserName on User { name }`);
    assert.ok(expanded.errors, 'Repeated fragments must count toward the field budget');
    const oversized = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ query: `${' '.repeat(33000)}{ user(name:"Alice") { name } }` }),
    });
    assert.equal(oversized.status, 413);
  });
});
