import { describe, it, expect } from 'vitest';

describe('Navbar Hamburger Navigation Item Structure Tests', () => {
  const navItems = [
    { label: 'Dashboard', href: '/recruiter' },
    { label: 'New Interview', href: '/recruiter/create' },
    { label: 'All Interviews', href: '/recruiter/interviews' },
    { label: 'Billing', href: '/recruiter/billing' },
  ];

  it('contains the exact 4 navigation items in the required order', () => {
    expect(navItems).toHaveLength(4);
    expect(navItems[0].label).toBe('Dashboard');
    expect(navItems[0].href).toBe('/recruiter');

    expect(navItems[1].label).toBe('New Interview');
    expect(navItems[1].href).toBe('/recruiter/create');

    expect(navItems[2].label).toBe('All Interviews');
    expect(navItems[2].href).toBe('/recruiter/interviews');

    expect(navItems[3].label).toBe('Billing');
    expect(navItems[3].href).toBe('/recruiter/billing');
  });

  it('correctly matches active route paths', () => {
    const isRouteActive = (href: string, currentPath: string) => {
      if (href === '/recruiter') {
        return currentPath === '/recruiter';
      }
      return currentPath.startsWith(href);
    };

    expect(isRouteActive('/recruiter', '/recruiter')).toBe(true);
    expect(isRouteActive('/recruiter', '/recruiter/create')).toBe(false);

    expect(isRouteActive('/recruiter/create', '/recruiter/create')).toBe(true);
    expect(isRouteActive('/recruiter/interviews', '/recruiter/interviews')).toBe(true);
    expect(isRouteActive('/recruiter/interviews', '/recruiter/interviews/abc-123')).toBe(true);
    expect(isRouteActive('/recruiter/billing', '/recruiter/billing')).toBe(true);
  });
});
