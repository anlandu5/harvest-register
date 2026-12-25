// Only for public output and the confirmation receipt. Stored values are never rewritten.
function publicValue(label, value) {
  if (!value) return ''
  const text = String(value)
  const emailField = /邮箱|郵箱|邮件地址|郵件地址|电邮|電郵|e[\s-]?mail/i.test(
    label.normalize('NFKC')
  )
  if (emailField && !/[^\s@＠]\s*[@＠]\s*[^\s@＠]/u.test(text)) return '*****'
  return text.replace(
    /([^\s@＠,，;；<>、:：]+)(\s*[@＠])(?=\s*[^\s@＠,，;；<>、])/gu,
    (_, local, at) => Array.from(local).slice(0, -5).join('') + '*****' + at
  )
}
