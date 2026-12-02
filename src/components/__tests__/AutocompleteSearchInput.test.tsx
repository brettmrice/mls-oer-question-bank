import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { AutocompleteSearchInput } from '@/components/AutocompleteSearchInput';
import { VocabularyIndex } from '@/lib/fuzzySearch';

const VOCAB = new VocabularyIndex([
  ['bacillus', 400],
  ['bacilli', 120],
  ['bacitracin', 80],
]);

function Harness() {
  const [val, setVal] = useState('');
  return (
    <AutocompleteSearchInput
      ariaLabel="Keyword Search"
      value={val}
      onChange={setVal}
      vocabulary={VOCAB}
    />
  );
}

describe('AutocompleteSearchInput', () => {
  it('shows word-only suggestions after 2+ characters and replaces active word on selection', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const input = screen.getByRole('combobox', { name: 'Keyword Search' });
    await user.type(input, 'gram ba');

    expect(screen.getByRole('listbox')).toBeInTheDocument();
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['bacillus', 'bacilli', 'bacitracin']);

    await user.keyboard('{ArrowDown}{Enter}');
    expect(input).toHaveValue('gram bacillus');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
