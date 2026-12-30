const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const Excel = require('@andreeewill/exceljs');
const BrowserExcel = require('@andreeewill/exceljs/dist/exceljs.min.js');

test('the browser import bundle reads streamed server workbooks', async () => {
  const stream = new PassThrough();
  const chunks = [];
  stream.on('data', chunk => chunks.push(chunk));
  const writer = new Excel.stream.xlsx.WorkbookWriter({ stream });
  const sheet = writer.addWorksheet('Envanter');
  sheet.addRow(['Çalışan', 'Adet']).commit();
  sheet.addRow(['Şebnem Üçgül', 6]).commit();
  sheet.commit();
  await writer.commit();

  const book = new BrowserExcel.Workbook();
  await book.xlsx.load(Buffer.concat(chunks));
  const imported = book.getWorksheet('Envanter');
  assert.equal(imported.getCell('A2').value, 'Şebnem Üçgül');
  assert.equal(imported.getCell('B2').value, 6);
});
