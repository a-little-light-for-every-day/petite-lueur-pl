import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../wrangler.qa.jsonc', import.meta.url), 'utf8'));

test('ready-stock QA worker is isolated from production D1, email, and sync', () => {
  assert.equal(config.name, 'pl3-ready-qa');
  assert.notEqual(config.name, 'pl3-staging-api');
  assert.deepEqual(config.d1_databases.map(x => [x.binding, x.database_name, x.database_id]), [
    ['DB', 'pl3-ready-qa-20261125', 'cf1d1820-bdd6-41c3-82a0-917fb7b6e9f6']
  ]);
  assert.equal(config.vars.PL3_OPS_MAIL_ENABLED, 'false');
  assert.equal(config.vars.PL3_OPS_SYNC_ENABLED, 'false');
  assert.equal(config.vars.PL3_GMAIL_OAUTH_STATUS, 'disabled');
  assert.equal(config.vars.PL3_PRODUCTION_CUTOVER, 'false');
  assert.equal(config.vars.PL3_SYNC_ALLOW_QA, 'false');
  assert.equal(config.vars.PL3_ENABLE_TEST_ROUTES, 'true');
  assert.equal(config.vars.PL3_QA_OTP_ENABLED, 'true');
  assert.equal(config.vars.PL3_QA_OTP_EMAIL, 'pl3-qa@example.invalid');
  assert.equal(config.vars.PL3_QA_OTP_SECRET, undefined);
  assert.equal(config.vars.PL3_ADMIN_EMAIL, 'pl3-qa@example.invalid');
  assert.equal(config.triggers, undefined);
  assert.equal(config.vars.GMAIL_SENDER, undefined);
  assert.equal(config.vars.PL3_SYNC_WEBHOOK_URL, undefined);
  assert.equal(config.vars.PL3_FORMAL_SHEETS_WEBHOOK_URL, undefined);
  assert.equal(config.vars.PL3_FORMAL_NOTION_WEBHOOK_URL, undefined);
});