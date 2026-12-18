import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const colleagues = vi.hoisted(() => [{ id: 't1', name: 'Tom Stevens', email: null, photo: null }]);
vi.mock('@/hooks/useColleagues', () => ({ useColleagues: () => ({ colleagues, loading: false }) }));

import { MentionText } from '@/components/mentions/MentionText';

describe('MentionText plain', () => {
  it('renders text and a pill', () => {
    const { container } = render(<MentionText mode="plain" text="with @Tom Stevens" />);
    expect(container.textContent).toContain('with ');
    expect(screen.getByLabelText('Tom Stevens')).toBeInTheDocument();
  });

  it('keeps line breaks, markup characters and emails as text', () => {
    const { container } = render(<MentionText mode="plain" text={'mail jan@acme.be\n<b>x</b>'} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(container.textContent).toBe('mail jan@acme.be\n<b>x</b>');
    expect(container.firstChild).toHaveClass('whitespace-pre-wrap');
  });
});

describe('MentionText rich', () => {
  const html = (text: string) => render(<MentionText mode="rich" text={text} />).container;

  it('keeps formatting and turns names into pills', () => {
    const c = html('<h2>A</h2><ul><li><p>met <strong>@Tom Stevens</strong></p></li></ul>');
    expect(c.querySelector('h2')).toHaveTextContent('A');
    expect(c.querySelector('ul > li > p > strong [role="img"]')).toHaveAttribute('aria-label', 'Tom Stevens');
  });

  it('keeps tables, links and images', () => {
    const c = html(
      '<table>\n<tbody>\n<tr>\n<td colspan="2">x</td></tr></tbody></table><a href="https://a.be">l</a><img src="https://a.be/i.png" alt="i">',
    );
    expect(c.querySelector('td')).toHaveAttribute('colspan', '2');
    expect(c.querySelector('a')).toHaveAttribute('href', 'https://a.be');
    expect(c.querySelector('a')).toHaveAttribute('rel', 'noopener noreferrer');
    expect(c.querySelector('img')).toHaveAttribute('src', 'https://a.be/i.png');
  });

  it('strips scripts, handlers, styles and unsafe urls', () => {
    const c = html(
      '<script>bad()</script><style>p{}</style><p onclick="bad()" style="position:fixed" class="x">ok</p>' +
        '<a href="java\nscript:bad()">l</a><img src="javascript:bad()" onerror="bad()"><iframe src="https://x"></iframe>' +
        '<svg><a href="javascript:bad()">s</a></svg><form action="https://x"><font>kept</font></form>',
    );
    expect(c.innerHTML).not.toMatch(/bad|script|style|onclick|onerror|iframe|form|svg|class/);
    expect(c.querySelector('img')).toBeNull();
    expect(c).toHaveTextContent('kept');
  });
});

describe('MentionPill', () => {
  it('puts the name on the surrounding text baseline', () => {
    render(<MentionText mode="plain" text="@Tom Stevens" />);
    expect(screen.getByLabelText('Tom Stevens').querySelector('.self-baseline')).toHaveTextContent('Tom Stevens');
  });

  it('keeps the photo evenly inside the pill', () => {
    render(<MentionText mode="plain" text="@Tom Stevens" />);
    expect(screen.getByLabelText('Tom Stevens')).toHaveClass('py-0.5', 'pl-0.5', 'pr-2', 'leading-4');
  });

  it('lightens its background on hover', () => {
    render(<MentionText mode="plain" text="@Tom Stevens" />);
    expect(screen.getByLabelText('Tom Stevens')).toHaveClass('transition-colors', 'hover:bg-primary/20');
  });
});
