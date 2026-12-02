import { describe, expect, it } from 'vitest'

import { issueDetailsSchema, issueIdSchema, issueSchema, statusUpdateSchema } from '@/lib/schemas'

const report = {
  description: 'A deep pothole in the left lane near the bus stop.',
  category: 'pothole',
  address: '12 Example Street',
  lat: '22.5726',
  lng: '88.3639',
}

const ID = '0b5f7f0e-58c1-4d0e-9a43-0a4b7f1d2c3e'

describe('a report from the public form', () => {
  it('accepts an ordinary report and turns the coordinates into numbers', () => {
    expect(issueSchema.parse(report)).toEqual({ ...report, lat: 22.5726, lng: 88.3639 })
  })

  it('trims the text fields', () => {
    const parsed = issueSchema.parse({ ...report, description: `  ${report.description}\n`, address: ' 12 Example Street ' })
    expect(parsed.description).toBe(report.description)
    expect(parsed.address).toBe('12 Example Street')
  })

  it('reads empty coordinates as "no pin"', () => {
    expect(issueSchema.parse({ ...report, lat: '', lng: '  ' })).toMatchObject({ lat: null, lng: null })
    expect(issueSchema.parse({ ...report, lat: null, lng: undefined })).toMatchObject({ lat: null, lng: null })
  })

  it.each([
    ['a description that is too short', { description: 'pothole' }],
    ['a description that is only spaces', { description: ' '.repeat(40) }],
    ['a description that is too long', { description: 'a'.repeat(2001) }],
    ['a category that is not on the list', { category: 'earthquake' }],
    ['a category borrowed from Object', { category: 'constructor' }],
    ['no category', { category: '' }],
    ['no address', { address: '   ' }],
    ['an address that is too long', { address: 'a'.repeat(301) }],
    ['a latitude out of range', { lat: '90.0001' }],
    ['a longitude out of range', { lng: '-180.5' }],
    ['a latitude that is not a number', { lat: 'north' }],
    ['an infinite latitude', { lat: 'Infinity' }],
    ['a huge exponent', { lng: '1e999' }],
    ['a very long number', { lat: `1.${'0'.repeat(40)}` }],
  ])('refuses %s', (_case, change) => {
    expect(issueSchema.safeParse({ ...report, ...change }).success).toBe(false)
  })

  it('accepts the longest description and address allowed', () => {
    const parsed = issueSchema.safeParse({ ...report, description: 'a'.repeat(2000), address: 'b'.repeat(300) })
    expect(parsed.success).toBe(true)
  })

  it('reads a file or a missing value in a text field as empty, without throwing', () => {
    const file = new File(['<script>'], 'description.html', { type: 'text/html' })
    const parsed = issueSchema.safeParse({ description: file, category: file, address: null, lat: file, lng: {} })

    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(Object.keys(parsed.error.flatten().fieldErrors).sort()).toEqual(['address', 'category', 'description'])
    }
  })

  it('explains each problem in plain words', () => {
    const parsed = issueSchema.safeParse({ description: 'short', category: 'nope', address: '', lat: '200', lng: 'x' })
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(parsed.error.flatten().fieldErrors).toEqual({
        description: ['Please provide a more detailed description.'],
        category: ['Please select a category.'],
        address: ['Address is required.'],
        lat: ['Latitude must be between -90 and 90.'],
        lng: ['Longitude must be between -180 and 180.'],
      })
    }
  })
})

describe('a report id', () => {
  it('is a UUID and nothing else', () => {
    expect(issueIdSchema.safeParse(ID).success).toBe(true)
    for (const value of ['', '1', '../../etc/passwd', `${ID}/../x`, `${ID} `, 'issues/abc.jpg', null, 7, {}]) {
      expect(issueIdSchema.safeParse(value).success).toBe(false)
    }
  })
})

describe('staff edits', () => {
  const details = {
    id: ID,
    status: 'In Progress',
    priority: 'High',
    reason: 'Crew booked for Friday',
    address: '14 Example Street',
    lat: 22.5,
    lng: 88.3,
  }

  it('accepts a status from the list only', () => {
    expect(statusUpdateSchema.safeParse({ id: ID, status: 'Resolved' }).success).toBe(true)
    expect(statusUpdateSchema.safeParse({ id: ID, status: 'Deleted' }).success).toBe(false)
    expect(statusUpdateSchema.safeParse({ id: 'not-an-id', status: 'Resolved' }).success).toBe(false)
  })

  it('accepts a full edit and trims its text', () => {
    const parsed = issueDetailsSchema.parse({ ...details, reason: '  Crew booked for Friday ' })
    expect(parsed).toEqual(details)
  })

  it.each([
    ['a priority that is not on the list', { priority: 'Urgent' }],
    ['a note that is too long', { reason: 'a'.repeat(241) }],
    ['an empty note', { reason: '  ' }],
    ['an address that is too long', { address: 'a'.repeat(301) }],
    ['a latitude out of range', { lat: 91 }],
    ['a longitude out of range', { lng: -181 }],
    ['a latitude that is not a number', { lat: Number.NaN }],
    ['an infinite longitude', { lng: Number.POSITIVE_INFINITY }],
    ['a coordinate sent as text', { lat: '22.5' }],
    ['an id that is not a report id', { id: 'issues/1' }],
  ])('refuses %s', (_case, change) => {
    expect(issueDetailsSchema.safeParse({ ...details, ...change }).success).toBe(false)
  })

  it('drops fields it does not know', () => {
    const parsed = issueDetailsSchema.parse({ ...details, photo_key: 'issues/other.jpg', id2: 'x' })
    expect(Object.keys(parsed).sort()).toEqual(['address', 'id', 'lat', 'lng', 'priority', 'reason', 'status'])
  })
})
