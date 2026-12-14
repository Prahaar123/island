// store/appxmanifest.xml is electron-builder's appx template with our own
// Capabilities (uap11 graphicsCaptureWithoutBorder: no pink border around the
// screen while the glass captures it). It must keep every field the template has.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ours = fs.readFileSync(path.join(ROOT, 'store', 'appxmanifest.xml'), 'utf8');
const pkg = require('../package.json');

test('package.json builds the Store package from our manifest', () => {
  assert.strictEqual(pkg.build.appx.customManifestPath, 'store/appxmanifest.xml');
  assert.strictEqual(pkg.build.appx.capabilities, undefined, 'capabilities are written in the manifest');
});

test('the manifest keeps every placeholder of electron-builder\'s template but ${capabilities}', () => {
  const upstream = fs.readFileSync(require.resolve('app-builder-lib/templates/appx/appxmanifest.xml'), 'utf8');
  const fields = (s) => new Set([...s.matchAll(/\$\{([a-zA-Z0-9]+)\}/g)].map((m) => m[1]));
  const want = fields(upstream);
  want.delete('capabilities');
  assert.deepStrictEqual([...fields(ours)].sort(), [...want].sort());
});

test('it declares full trust and borderless capture, and uap11 is ignorable on old Windows', () => {
  assert.match(ours, /<rescap:Capability Name="runFullTrust"\/>/);
  assert.match(ours, /<uap11:Capability Name="graphicsCaptureWithoutBorder"\/>/);
  assert.match(ours, /xmlns:uap11="http:\/\/schemas\.microsoft\.com\/appx\/manifest\/uap\/windows10\/11"/);
  assert.match(ours, /IgnorableNamespaces="uap11"/);
});
