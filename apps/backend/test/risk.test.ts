import test from 'node:test'
import assert from 'node:assert/strict'
import { riskForText, structuredFindings } from '../src/server.js'
import { evaluateRisk, generateQuestions } from '../src/caseEngine.js'

test('emergency safety rules stop routine routing', () => {
  assert.equal(riskForText('chest pain and difficulty breathing'), 'EMERGENCY')
})

test('moderate symptoms remain distinct from emergency', () => {
  assert.equal(riskForText('stomach pain and nausea'), 'MODERATE')
})

test('mock AI returns structured gastrointestinal findings', () => {
  const result = structuredFindings('stomach pain and nausea for 3 days')
  assert.deepEqual(result.symptoms, ['stomach pain', 'nausea'])
  assert.equal(result.recommendedDepartment, 'Gastroenterology')
  assert.equal(result.duration, '3 days')
})

test('word durations and other departments are dynamically detected', () => {
  const neuro = structuredFindings('throbbing headache and dizzy since yesterday')
  assert.equal(neuro.recommendedDepartment, 'Neurology')
  assert.equal(neuro.duration, 'since yesterday')

  const derm = structuredFindings('itchy red skin rash for two weeks')
  assert.equal(derm.recommendedDepartment, 'Dermatology')
  assert.equal(derm.duration, '2 weeks')

  const resp = structuredFindings('persistent coughing since Monday')
  assert.equal(resp.recommendedDepartment, 'Pulmonology')
  assert.equal(resp.duration, 'since Monday'.toLowerCase())
})

test('adaptive questions change per department and skip duration if known', () => {
  const giWithDuration = structuredFindings('stomach pain for 3 days')
  const giQuestions = generateQuestions(giWithDuration)
  assert.ok(giQuestions.some(q => q.id === 'gi_character'))
  assert.ok(!giQuestions.some(q => q.id === 'timeline_duration'))

  const neuroWithoutDuration = structuredFindings('migraine headache')
  const neuroQuestions = generateQuestions(neuroWithoutDuration)
  assert.ok(neuroQuestions.some(q => q.id === 'neuro_character'))
  assert.ok(neuroQuestions.some(q => q.id === 'timeline_duration'))
})

test('safety flag answer escalates risk dynamically', () => {
  const result = evaluateRisk('mild stomach pain', [
    { questionId: 'safety_urgent_gi', prompt: 'Blood in stool?', answer: { value: 'Yes', flaggedRisk: 'POTENTIALLY_URGENT', flagReason: 'GI bleeding reported' } },
  ])
  assert.equal(result.level, 'POTENTIALLY_URGENT')

  const emergency = evaluateRisk('mild dizziness', [
    { questionId: 'safety_emergency_neuro', prompt: 'Weakness on one side?', answer: { value: 'Yes', flaggedRisk: 'EMERGENCY', flagReason: 'Stroke sign reported' } },
  ])
  assert.equal(emergency.level, 'EMERGENCY')
  assert.equal(emergency.emergency, true)
})
