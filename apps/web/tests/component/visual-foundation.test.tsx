// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Button } from '@/components/controls/button';
import { SelectableCard } from '@/components/controls/selectable-card';
import { VisualScope } from '@/components/ui/visual-scope';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { FormField } from '@/components/controls/form';
import { TextInput } from '@/components/controls/inputs';
import { runAxe } from '@/tests/support/axe';
import { DecorativeBackground } from '@/components/display/background-treatment';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataTable } from '@/components/display/table';
import { Widget } from '@/components/display/widget';
import { MetricTile } from '@/components/operational/primitives';

afterEach(cleanup);
describe('decorative background treatments', () => {
  const region = (selection: Parameters<typeof VisualScope>[0]['selection']) => render(
    <VisualScope selection={selection} data-testid="scope"><div className="relative isolate"><DecorativeBackground /><button type="button">Add contact</button></div></VisualScope>,
  );
  it('draws nothing by default and never adds a preset-driven background', () => {
    const { container } = region({ preset: 'expressive' });
    expect(container.querySelector('[data-decorative-background]')).toBeNull();
    expect(screen.getByTestId('scope')).not.toHaveAttribute('data-background');
  });
  for (const background of ['gradient', 'grid'] as const) {
    it(`draws the ${background} as hidden, non-interactive decoration behind the content`, () => {
      const { container } = region({ background });
      const layer = container.querySelector(`[data-decorative-background=${background}]`)!;
      expect(layer).toHaveAttribute('aria-hidden', 'true');
      expect(layer.className).toContain('pointer-events-none');
      expect(layer.className).toContain('-z-10');
      expect(screen.getByTestId('scope')).toHaveAttribute('data-background', background);
      expect(screen.getByRole('button', { name: 'Add contact' })).toBeVisible();
    });
  }
  it('falls back to the static gradient when WebGL is unavailable, without loading the 3D scene', () => {
    // jsdom has no WebGL, which is exactly the fallback case.
    const { container } = region({ background: 'ambient3d' });
    const layer = container.querySelector('[data-decorative-background]')!;
    expect(layer).toHaveAttribute('data-decorative-background', 'ambient3d-fallback');
    expect(layer).toHaveAttribute('aria-hidden', 'true');
    expect(layer.querySelector('canvas')).toBeNull();
  });
  it('lets a preview override the saved treatment', () => {
    const { container } = render(<VisualScope selection={{}}><DecorativeBackground treatment="grid" /></VisualScope>);
    expect(container.querySelector('[data-decorative-background=grid]')).not.toBeNull();
  });
});
describe('visual foundation behavior', () => {
  it('loading blocks activation and preserves the accessible name', () => {
    const click = vi.fn();
    render(<Button loading onClick={click}>Saving settings</Button>);
    const button = screen.getByRole('button', { name: 'Saving settings' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button);
    expect(click).not.toHaveBeenCalled();
  });
  it('selectable cards expose selection and leave decisions to callers', () => {
    const click = vi.fn();
    const { rerender } = render(<SelectableCard selected={false} onClick={click}>Services</SelectableCard>);
    fireEvent.click(screen.getByRole('button', { name: 'Services' }));
    expect(click).toHaveBeenCalledOnce();
    rerender(<SelectableCard selected>Services</SelectableCard>);
    expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true');
  });
  it('portals stay within their own scheme and preset boundary', async () => {
    render(<VisualScope selection={{ preset: 'expressive', appearance: 'dark' }} data-testid="scope"><Popover defaultOpen><PopoverTrigger>Filter</PopoverTrigger><PopoverContent>Scoped filter</PopoverContent></Popover></VisualScope>);
    const content = await screen.findByText('Scoped filter');
    expect(screen.getByTestId('scope')).toContainElement(content);
    expect(content.closest('[data-appearance]')).toHaveAttribute('data-appearance', 'dark');
  });
  it('filled fields retain accessible error relationships', async () => {
    const { container } = render(<VisualScope selection={{ preset: 'minimal', appearance: 'light' }}><FormField id="contact" label="Contact" error="Enter an address">{(props) => <TextInput {...props} variant="filled" />}</FormField></VisualScope>);
    const input = screen.getByRole('textbox', { name: 'Contact' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter an address');
    expect(await runAxe(container)).toEqual([]);
  });
});

describe('preset surfaces', () => {
  it('a table always sits on a frame that follows the preset', () => {
    const { container } = render(<DataTable columns={[{ key: 'name', header: 'Name', cell: (row: { id: string }) => row.id }]} rows={[{ id: 'Alfa' }]} rowKey={(row) => row.id} empty="None" />);
    expect(container.querySelector('[data-slot="table-frame"] table')).not.toBeNull();
  });
  it('an empty table keeps its frame instead of a bare line on the page', () => {
    const { container } = render(<DataTable columns={[{ key: 'name', header: 'Name', cell: (row: { id: string }) => row.id }]} rows={[]} rowKey={(row) => row.id} empty="No records yet." />);
    expect(container.querySelector('[data-slot="table-frame"]')).toHaveTextContent('No records yet.');
  });
  it('dashboard chart panels and the calendar board follow the preset like cards', () => {
    const css = readFileSync(join(__dirname, '..', '..', 'app', 'globals.css'), 'utf8');
    expect(css).toMatch(/:scope :where\(\[data-slot=card\], \[data-slot=operational-panel\], \[data-slot=metric-tile\], \[data-slot=table-frame\], \[data-slot=chart-panel\], \[data-slot=calendar-board\]\) \{\s+border-radius: var\(--visual-radius\);/);
    expect(css).toMatch(/:scope :where\(\[data-slot=metric-tile\], \[data-slot=table-frame\], \[data-slot=chart-panel\], \[data-slot=calendar-board\]\) \{\s+box-shadow: var\(--visual-elevation\);/);
  });
  it('a dashboard widget is the shared card, so Appearance reaches it', () => {
    render(<Widget title="Organizations" value={3} />);
    expect(screen.getByRole('heading', { name: 'Organizations' }).closest('section')).toHaveAttribute('data-slot', 'card');
  });
  it('an inline metric tile keeps its label beside the figure in one tile', () => {
    render(<MetricTile layout="inline" label="Contacts" value={93} />);
    const tile = screen.getByText('Contacts').closest('[data-slot="metric-tile"]');
    expect(tile).toContainElement(screen.getByText('93'));
  });
  it('nested surfaces drop their own shadow and a nested table frame gives way', () => {
    const css = readFileSync(join(__dirname, '..', '..', 'app', 'globals.css'), 'utf8');
    expect(css).toMatch(/:scope :is\(\[data-slot=card\], \[data-slot=operational-panel\], \[data-slot=table-frame\]\) :where\(\[data-slot=card\], \[data-slot=operational-panel\], \[data-slot=metric-tile\]\) \{\s+box-shadow: none;/);
    expect(css).toMatch(/:is\(\[data-slot=card\], \[data-slot=operational-panel\][^)]*\) \[data-slot=table-frame\] \{\s+border: 0;/);
    // Buttons take the preset's control depth, except text-like and disabled ones.
    expect(css).toMatch(/:scope :where\(\[data-slot=button\]\):not\(\[data-variant=ghost\], \[data-variant=link\], :disabled, \[aria-disabled=true\]\) \{\s+box-shadow: var\(--visual-control-elevation\);/);
  });
});
