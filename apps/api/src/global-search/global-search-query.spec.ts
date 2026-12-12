import { interpretGlobalSearch } from './global-search-query';

describe('interpretGlobalSearch', () => {
  it('separates a person from a leave category', () => {
    expect(interpretGlobalSearch('Akash leaves')).toMatchObject({ terms: ['akash'], categories: ['leave'] });
  });

  it('retains each part of a multiword person name', () => {
    expect(interpretGlobalSearch('Akash Pandey attendance')).toMatchObject({ terms: ['akash', 'pandey'], categories: ['attendance'] });
  });

  it('turns status-only queries into supported status filters', () => {
    expect(interpretGlobalSearch('Leave pending')).toMatchObject({ terms: [], categories: ['leave'], statuses: { leave: ['PENDING'] } });
  });

  it('interprets relative date words without treating them as record text', () => {
    expect(interpretGlobalSearch('Attendance today')).toMatchObject({ terms: [], categories: ['attendance'], date: 'today' });
  });

  it('retains meaningful record words like laptop as a search term', () => {
    expect(interpretGlobalSearch('Laptop')).toMatchObject({ terms: ['laptop'], categories: ['assets'] });
  });
});
