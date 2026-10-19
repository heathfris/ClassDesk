// @vitest-environment jsdom
import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it} from 'vitest';
import Result from './Result';
afterEach(cleanup);
it('shows a count, its retained-data boundary and no invented completion or attendance tables',()=>{
 render(<Result actionLabel="统计发布次数" value={{publicationCount:{kind:'作业',total:3,scope:'retained'},summary:'当前保留的已发布作业共3次。',basis:'按已发布过的任务记录计数，每条任务计一次；不含未发布草稿。',limitations:['已彻底清理的历史无法追溯，不能当作完整历史累计。']}}/>);
 expect(screen.getByText('当前保留的已发布作业共3次。')).toBeTruthy();expect(screen.getByText(/彻底清理/)).toBeTruthy();expect(screen.queryByRole('table')).toBeNull();expect(screen.queryByText(/已完成，结果已保存/)).toBeNull();
});
