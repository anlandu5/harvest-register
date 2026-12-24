// Build a standards-based XLSX in memory. No external requests or formula evaluation.
function workbook(fields, items) {
  const utf = new TextEncoder()
  function zip(files) {
    const chunks = [],
      index = []
    let offset = 0
    const pack = (...fields) =>
      new Uint8Array(
        fields.flatMap(([n, count]) =>
          Array.from({ length: count }, (_, i) => (n >>> (8 * i)) & 255)
        )
      )
    const table = Array.from({ length: 256 }, (_, x) => {
      for (let i = 0; i < 8; i++) x = x & 1 ? (x >>> 1) ^ 0xedb88320 : x >>> 1
      return x
    })
    for (const [path, text] of Object.entries(files)) {
      const body = utf.encode(text),
        name = utf.encode(path)
      let crc = -1
      for (const b of body) crc = table[(crc ^ b) & 255] ^ (crc >>> 8)
      const common = [
        [20, 2],
        [0, 2],
        [0, 2],
        [0, 2],
        [33, 2],
        [~crc, 4],
        [body.length, 4],
        [body.length, 4],
        [name.length, 2],
        [0, 2],
      ]
      const header = pack([0x04034b50, 4], ...common)
      chunks.push(header, name, body)
      index.push(
        pack([0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]),
        name
      )
      offset += header.length + name.length + body.length
    }
    const size = index.reduce((sum, v) => sum + v.length, 0),
      n = index.length / 2
    return new Blob(
      [
        ...chunks,
        ...index,
        pack([0x06054b50, 4], [0, 4], [n, 2], [n, 2], [size, 4], [offset, 4], [0, 2]),
      ],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
    )
  }
  const xml = (s) =>
    String(s)
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const rns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const rels = (entries) =>
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    entries
      .map(
        ([type, path], i) =>
          '<Relationship Id="rId' +
          (i + 1) +
          '" Type="' +
          rns +
          '/' +
          type +
          '" Target="' +
          path +
          '"/>'
      )
      .join('') +
    '</Relationships>'
  const column = (n) =>
    n > 26
      ? column(Math.floor((n - 1) / 26)) + column(((n - 1) % 26) + 1)
      : String.fromCharCode(64 + n)
  const names = [
    ...fields.map((f) => f.label + (f.active ? '' : '（停用）')),
    '收菜时间（北京）',
    '登记时间（北京）',
  ]
  function row(values, i) {
    const cells = values
      .map((v, j) => {
        const ref = column(j + 1) + i
        if (i > 1 && j >= fields.length && Number(v.slice(0, 4)) >= 1901) {
          const serial = Date.parse(v.replace(' ', 'T') + 'Z') / 86400000 + 25569
          return '<c r="' + ref + '" s="2"><v>' + serial + '</v></c>'
        }
        if (
          i > 1 &&
          fields[j]?.type === 'number' &&
          v !== '' &&
          v.length < 16 &&
          Number.isFinite(Number(v))
        )
          return '<c r="' + ref + '"><v>' + Number(v) + '</v></c>'
        return (
          '<c r="' +
          ref +
          '" t="inlineStr" s="' +
          (i === 1 ? 1 : 0) +
          '"><is><t xml:space="preserve">' +
          xml(v) +
          '</t></is></c>'
        )
      })
      .join('')
    return (
      '<row r="' + i + '"' + (i === 1 ? ' ht="26" customHeight="1"' : '') + '>' + cells + '</row>'
    )
  }
  const rows = items.map((r, i) =>
    row(
      [
        ...fields.map((f) => (f.key === 'grower' ? r.grower : r.extra[f.key] || '')),
        r.harvest_time,
        r.submitted_at,
      ],
      i + 2
    )
  )
  const cols = names
    .map(
      (s, i) =>
        '<col min="' +
        (i + 1) +
        '" max="' +
        (i + 1) +
        '" width="' +
        Math.max(i >= fields.length ? 26 : fields[i].type === 'memo' ? 46 : 21, s.length * 2 + 6) +
        '" customWidth="1"/>'
    )
    .join('')
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
  return zip({
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' +
      mime +
      'sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="' +
      mime +
      'worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="' +
      mime +
      'styles+xml"/></Types>',
    '_rels/.rels': rels([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml':
      '<workbook xmlns="' +
      ns +
      '" xmlns:r="' +
      rns +
      '"><sheets><sheet name="收菜记录" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': rels([
      ['worksheet', 'worksheets/sheet1.xml'],
      ['styles', 'styles.xml'],
    ]),
    'xl/styles.xml':
      '<styleSheet xmlns="' +
      ns +
      '"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Microsoft YaHei"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF296346"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf xfId="0" fontId="0" fillId="0" borderId="0" numFmtId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf><xf xfId="0" fontId="1" fillId="2" borderId="0" numFmtId="0" applyFill="1" applyFont="1"/><xf xfId="0" fontId="0" fillId="0" borderId="0" numFmtId="164" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    'xl/worksheets/sheet1.xml':
      '<worksheet xmlns="' +
      ns +
      '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>' +
      cols +
      '</cols><sheetData>' +
      row(names, 1) +
      rows.join('') +
      '</sheetData><autoFilter ref="A1:' +
      column(names.length) +
      String(items.length + 1) +
      '"/></worksheet>',
  })
}
function exportRows(fields, items) {
  const a = document.createElement('a')
  a.download = '收菜记录-' + localTime().slice(0, 10) + '.xlsx'
  a.href = URL.createObjectURL(workbook(fields, items))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

