// 開発用：生徒ダッシュボードの画面を、仮の結果でこのPCに表示して確かめる（GASなしで）
import { readFileSync, writeFileSync } from 'node:fs'
import { buildResults } from '../src/core/results'
import { buildManifest } from '../src/export/dashboard'
import type { Project } from '../src/state/project'
import { openPdf, renderPage } from './pdf-node'

const out = process.argv[2]
let seed = 7
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const questions = Array.from({ length: 20 }, (_, i) => ({
  no: i + 1, points: i < 15 ? 2 : 4, viewpoint: (i % 4 === 3 ? 'thinking' : 'knowledge') as 'thinking' | 'knowledge',
  answerRect: { x: 0, y: 0, w: 1, h: 1 }, numberRect: { x: 0, y: 0, w: 1, h: 1 }, answer: ['酸化銅', 'ウ', '光合成', '呼吸', 'H2O+CO2'][i % 5], kind: 'manual' as const, choices: [],
}))
const students = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, grade: '2', cls: 'A', num: i + 1, name: `ダミー生徒${i + 1}`, email: `dummy${i + 1}@example.ed.jp`, absent: i === 29 }))
const sheets = students.filter(s => !s.absent).map((s, i) => ({ id: `p${i}`, page: i + 1, studentId: s.id, confidence: 1, skewDeg: 0 }))
const marks: Project['marks'] = {}
for (const [i, sh] of sheets.entries()) {
  const skill = 0.25 + (i / 30) * 0.7
  marks[sh.id] = Object.fromEntries(questions.map(q => [q.no, rand() < skill ? { result: 'correct' as const } : rand() < 0.3 && q.points > 2 ? { result: 'partial' as const, score: 2 } : { result: 'wrong' as const }]))
}
const project: Project = { template: { pageWidth: 1, pageHeight: 1, frame: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], questions }, students, sheets, marks }
const manifest = buildManifest(buildResults(project), { testId: 'demo', title: '2学期中間考査 2年理科（見本）', showAnswers: true })
const page = await renderPage(await openPdf('../samples/seitourei.pdf'), 1, 1.2)
const img = 'data:image/jpeg;base64,' + page.canvas.toBuffer('image/jpeg', 80).toString('base64')

const me = manifest.students[4]
const result = {
  testId: manifest.testId, title: manifest.title, createdAt: manifest.createdAt, label: me.label, total: me.total, knowledge: me.knowledge,
  thinking: me.thinking, marks: me.marks, questions: manifest.questions, max: manifest.max, maxKnowledge: manifest.maxKnowledge,
  maxThinking: manifest.maxThinking, count: manifest.count, average: manifest.average, distribution: manifest.distribution, bin: me.bin,
}
const stub = `<script>
  // google.script.run のものまね
  window.google = { script: { run: (function make(ok, ng) { return new Proxy({}, { get(_, k) {
    if (k === 'withSuccessHandler') return f => make(f, ng)
    if (k === 'withFailureHandler') return f => make(ok, f)
    return () => setTimeout(() => ok(k === 'getMyResults' ? ${JSON.stringify({ email: me.email, results: [result] })} : ${JSON.stringify(img)}), 200)
  } }) })() } }
</script>`
let html = readFileSync('../dashboard/student.html', 'utf8')
html = html.replace("<?!= include_('styles') ?>", readFileSync('../dashboard/styles.html', 'utf8') + stub).replace('<?= previewAs ?>', '""')
writeFileSync(out, html)
console.log('written', out, 'student', me.label, 'total', me.total, '/', manifest.max, 'bins', JSON.stringify(manifest.distribution.map(b => b.count)))
