/**
 * 의존성 없는 최소 XLSX 생성기.
 * fflate로 OOXML(zip)을 직접 조립한다 — 서버 없이 브라우저에서 바로 다운로드.
 */
import { strToU8, zipSync } from 'fflate';
import type { ExportRow } from './csv';
import { CSV_HEADER } from './csv';

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function textCell(ref: string, value: string, style = 0): string {
  const s = style ? ` s="${style}"` : '';
  return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

export function buildSheetXml(rows: ExportRow[]): string {
  const lastDataRow = rows.length + 1;
  const totalRow = lastDataRow + 1;

  const header = CSV_HEADER.map((h, i) => textCell(`${colName(i)}1`, h, 1)).join('');

  const body = rows
    .map((row, idx) => {
      const r = idx + 2;
      return [
        `<row r="${r}">`,
        textCell(`A${r}`, row.date),
        textCell(`B${r}`, row.type),
        textCell(`C${r}`, row.merchant),
        textCell(`D${r}`, row.category),
        textCell(`E${r}`, row.account),
        `<c r="F${r}" s="2"><v>${row.amount}</v></c>`,
        textCell(`G${r}`, row.memo),
        textCell(`H${r}`, row.flow_type),
        textCell(`I${r}`, row.account_code),
        textCell(`J${r}`, row.kosis_code),
        textCell(`K${r}`, row.payment_method),
        textCell(`L${r}`, row.owner_type),
        textCell(`M${r}`, row.tax_tag),
        `</row>`,
      ].join('');
    })
    .join('');

  const sum = rows.reduce((acc, r) => acc + r.amount, 0);
  const footer = rows.length
    ? `<row r="${totalRow}">${textCell(`A${totalRow}`, '합계', 1)}<c r="F${totalRow}" s="2"><f>SUM(F2:F${lastDataRow})</f><v>${sum}</v></c></row>`
    : '';

  const dimension = `A1:M${rows.length ? totalRow : 1}`;

  return `${XML_HEAD}
<worksheet xmlns="${NS_MAIN}">
  <dimension ref="${dimension}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>
    <col min="1" max="1" width="12" customWidth="1"/>
    <col min="2" max="2" width="8" customWidth="1"/>
    <col min="3" max="3" width="24" customWidth="1"/>
    <col min="4" max="4" width="12" customWidth="1"/>
    <col min="5" max="5" width="20" customWidth="1"/>
    <col min="6" max="6" width="14" customWidth="1"/>
    <col min="7" max="7" width="26" customWidth="1"/>
    <col min="8" max="8" width="14" customWidth="1"/>
    <col min="9" max="9" width="24" customWidth="1"/>
    <col min="10" max="10" width="24" customWidth="1"/>
    <col min="11" max="11" width="24" customWidth="1"/>
    <col min="12" max="12" width="16" customWidth="1"/>
    <col min="13" max="13" width="28" customWidth="1"/>
  </cols>
  <sheetData><row r="1">${header}</row>${body}${footer}</sheetData>
  <autoFilter ref="A1:M${lastDataRow}"/>
</worksheet>`;
}

function buildStylesXml(): string {
  return `${XML_HEAD}
<styleSheet xmlns="${NS_MAIN}">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0;-#,##0"/></numFmts>
  <fonts count="2">
    <font><sz val="11"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="11"/><name val="맑은 고딕"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEAF2EC"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Regular" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

export function buildXlsx(rows: ExportRow[], sheetName = '거래내역'): Uint8Array {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`${XML_HEAD}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`),
    '_rels/.rels': strToU8(`${XML_HEAD}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    'xl/workbook.xml': strToU8(`${XML_HEAD}
<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">
  <sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${XML_HEAD}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="${NS_REL}/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="${NS_REL}/styles" Target="styles.xml"/>
</Relationships>`),
    'xl/styles.xml': strToU8(buildStylesXml()),
    'xl/worksheets/sheet1.xml': strToU8(buildSheetXml(rows)),
  };
  return zipSync(files, { level: 6 });
}
