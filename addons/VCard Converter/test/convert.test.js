import test from "node:test";
import assert from "node:assert/strict";
import { decodeBytes } from "../core/decode.js";
import { parseVCards } from "../core/parse.js";
import { convert, toCSV } from "../core/convert.js";

const one = (text, opt) => convert(text, opt).rows[0];

test("vCard 3.0 Apple: types, groups, escaped newline in ADR", () => {
  const r = one(`BEGIN:VCARD\r\nVERSION:3.0\r\nN:Bustamante;Kean Jaime;;;\r\nFN:Kean Jaime Bustamante\r\nitem1.ADR;type=HOME;type=pref:;;848 President St\\n#5;Brooklyn;NY;11216;United States\r\nitem1.X-ABADR:us\r\nitem2.TEL:555-1\r\nitem2.X-ABLabel:_$!<Mobile>!$_\r\nTEL;type=CELL;type=VOICE;type=pref:(718) 499-3700\r\nEND:VCARD`);
  assert.equal(r["First Name"], "Kean Jaime");
  assert.equal(r["Last Name"], "Bustamante");
  assert.equal(r["Address 1 Type"], "Home");
  assert.equal(r["Address 1 Street"], "848 President St\n#5");
  assert.equal(r["Phone 1 Value"], "555-1");
  assert.equal(r["Phone 1 Type"], "Mobile");
  assert.equal(r["Phone 2 Type"], "Cell");
  assert.equal(r["X-ABADR"], "us");
});

test("vCard 2.1: bare types, quoted-printable UTF-8 with soft breaks, CHARSET", () => {
  const text = "BEGIN:VCARD\nVERSION:2.1\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=BCrgen\nFN;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:J=C3=BCrgen =\nM=C3=BCller\nTEL;WORK;VOICE:+49 30 123\nTEL;CELL:+49 170 1\nNOTE;ENCODING=QUOTED-PRINTABLE:line1=0Aline2\nEND:VCARD\n";
  const r = one(text);
  assert.equal(r["Last Name"], "Müller");
  assert.equal(r["Display Name"], "Jürgen Müller");
  assert.equal(r["Phone 1 Type"], "Work");
  assert.equal(r["Phone 2 Type"], "Cell");
  assert.equal(r["Notes"], "line1\nline2");
});

test("vCard 2.1 latin-1 QP charset", () => {
  const r = one("BEGIN:VCARD\nVERSION:2.1\nN;CHARSET=ISO-8859-1;ENCODING=QUOTED-PRINTABLE:Mu=F1oz;Jos=E9\nEND:VCARD");
  assert.equal(r["Last Name"], "Muñoz");
  assert.equal(r["Display Name"], "José Muñoz");
});

test("vCard 4.0: quoted TYPE, tel: URI, PREF, KIND, structured ORG, CATEGORIES list", () => {
  const r = one(`BEGIN:VCARD\nVERSION:4.0\nFN:Ada Lovelace\nN:Lovelace;Ada;Augusta;Countess;\nKIND:individual\nORG:Analytical Engines;Research\nTEL;VALUE=uri;TYPE="work,voice";PREF=1:tel:+44-20-1\nEMAIL;TYPE=home:ada@example.com\nCATEGORIES:a,b\\,c,d\nPHOTO:data:image/png;base64,AAAA\nBDAY:--0610\nEND:VCARD`);
  assert.equal(r["Prefix"], "Countess");
  assert.equal(r["Company"], "Analytical Engines");
  assert.equal(r["Department"], "Research");
  assert.equal(r["Phone 1 Value"], "+44-20-1");
  assert.equal(r["Phone 1 Type"], "Work");
  assert.equal(r["Categories"], "a, b,c, d");
  assert.equal(r["Kind"], "individual");
  assert.match(r["Photo"], /^Yes \(embedded/);
  assert.equal(r["Birthday"], "--0610");
  assert.equal(one(`BEGIN:VCARD\nVERSION:4.0\nFN:X\nPHOTO:data:image/png;base64,AAAA\nEND:VCARD`, { includePhotoData: true })["Photo"], "data:image/png;base64,AAAA");
});

test("folded lines, base64 photo, CR-only endings, lowercase tags, BOM", () => {
  const text = "\ufeffbegin:vcard\rversion:3.0\rfn:Long\r Name\rPHOTO;ENCODING=b;TYPE=JPEG:AAAA\r  BBBB\r\rnote:hi\\, there\rend:vcard\r";
  const cards = parseVCards(text);
  assert.equal(cards.length, 1);
  const r = convert(text).rows[0];
  assert.equal(r["Display Name"], "LongName");
  assert.match(r["Photo"], /^Yes \(embedded jpeg/);
  assert.equal(r["Notes"], "hi, there");
});

test("multiple cards, truncated last card kept, nested AGENT ignored, text outside cards ignored", () => {
  const text = "junk\nBEGIN:VCARD\nFN:A\nAGENT:\nBEGIN:VCARD\nFN:Nested\nEND:VCARD\nEND:VCARD\nBEGIN:VCARD\nFN:B\nEND:VCARD\nBEGIN:VCARD\nFN:C\n";
  assert.deepEqual(convert(text).rows.map((r) => r["Display Name"]), ["A", "B", "C"]);
});

test("name fallbacks: no N -> split FN; no FN -> from N; org-only; email-only", () => {
  assert.equal(one("BEGIN:VCARD\nFN:Mary Ann Smith\nEND:VCARD")["Last Name"], "Smith");
  assert.equal(one("BEGIN:VCARD\nN:Smith;Mary;;;\nEND:VCARD")["Display Name"], "Mary Smith");
  assert.equal(one("BEGIN:VCARD\nORG:Acme\\, Inc.\nEND:VCARD")["Display Name"], "Acme, Inc.");
  assert.equal(one("BEGIN:VCARD\nEMAIL:a@b.com\nEND:VCARD")["Display Name"], "a@b.com");
});

test("escaped separators inside structured values are not split", () => {
  const r = one("BEGIN:VCARD\nN:Smith\\; Jr;John;;;\nORG:A\\;B;Dept\nEND:VCARD");
  assert.equal(r["Last Name"], "Smith; Jr");
  assert.equal(r["Company"], "A;B");
});

test("flatten off keeps N and a single-line address", () => {
  const r = one("BEGIN:VCARD\nN:S;J;;;\nADR;TYPE=work:;;1 Main;NYC;NY;10001;US\nEND:VCARD", { flattenStructured: false });
  assert.equal(r["Name"], "S;J;;;");
  assert.equal(r["Address 1 Full"], "1 Main, NYC, NY, 10001, US");
});

test("includeCustom off drops X- fields but keeps typed multi-fields", () => {
  const r = one("BEGIN:VCARD\nFN:A\nX-FOO:bar\nX-SOCIALPROFILE;type=twitter:http://t/x\nEND:VCARD", { includeCustom: false });
  assert.equal(r["X-FOO"], undefined);
  assert.equal(r["Social Profile 1 Value"], "http://t/x");
});

test("unknown properties are kept", () => {
  const r = one("BEGIN:VCARD\nFN:A\nX-ANDROID-CUSTOM:vnd.x;1\nGEO:37.7;-122.4\nEND:VCARD");
  assert.equal(r["X-ANDROID-CUSTOM"], "vnd.x;1");
  assert.equal(r["Geo 1 Value"], "37.7;-122.4");
});

test("CSV escaping", () => {
  const { rows, columns } = convert('BEGIN:VCARD\nN:B;A;;;\nFN:A "Q", B\nNOTE:l1\\nl2\nEND:VCARD', { flattenStructured: false });
  assert.equal(toCSV(columns, rows), 'Display Name,Name,Notes\r\n"A ""Q"", B",B;A;;;,"l1\nl2"');
});

test("decodeBytes: UTF-8, UTF-16LE BOM, UTF-16BE, Windows-1252", () => {
  const s = "BEGIN:VCARD\nFN:José\nEND:VCARD";
  assert.equal(decodeBytes(new TextEncoder().encode(s)), s);
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, "utf16le")]);
  assert.equal(decodeBytes(le), s);
  assert.equal(decodeBytes(Buffer.from(s, "utf16le")), s);
  assert.equal(decodeBytes(Buffer.from(s, "latin1")), s);
});
