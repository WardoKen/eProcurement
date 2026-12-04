// The detail inputs stop at what each field allows: the TIN takes digits only
// (at most 14, grouped as typed), the RDO code 2-3 digits and one letter, and
// every other text field its max_length.
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DocumentDetailFields } from './DocumentDetails'
import { detailProblems, sanitizeDetailValue } from '../lib/documentDetails'
import { documentFieldsResponse } from '../test/fixtures'

const bir = documentFieldsResponse.documents.bir_registration

function Harness({ spec = bir }) {
  const [values, setValues] = useState({})
  return <DocumentDetailFields idPrefix="t" spec={spec} values={values} onChange={setValues} />
}

describe('document detail inputs', () => {
  it('keeps the TIN to 14 digits, grouped, and drops anything else', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const tin = screen.getByLabelText(/^TIN/)
    await user.type(tin, '12a3-456 789x0000099999')
    expect(tin).toHaveValue('123-456-789-00000')
  })

  it('takes an RDO code of 2-3 digits and one letter, in capitals', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const rdo = screen.getByLabelText(/^RDO code/)
    await user.type(rdo, '0834a99')
    expect(rdo).toHaveValue('083A')
    expect(rdo).toHaveAttribute('maxLength', '4')
  })

  it('stops other text fields at their max_length', () => {
    const field = { key: 'permit_no', label: 'Permit no.', type: 'text', max_length: 5, format: '' }
    expect(sanitizeDetailValue(field, 'MP-2026-0142')).toBe('MP-20')
  })

  it('checks the TIN and RDO code the way the server does', () => {
    const values = { tin: '123-456-789-0', rdo_code: '8', registered_name: 'Acme', date_registered: '2020-01-01' }
    const problems = detailProblems(bir, values, 'BIR Registration')
    expect(problems.tin).toMatch(/9-digit TIN/)
    expect(problems.rdo_code).toMatch(/081 or 083A/)
    expect(detailProblems(bir, { ...values, tin: '123-456-789-00000', rdo_code: '083A' }, 'BIR Registration')).toEqual({})
  })
})
