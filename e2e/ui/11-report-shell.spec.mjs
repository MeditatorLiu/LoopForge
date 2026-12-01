import {test,expect} from '@playwright/test';
import {reportTeam} from '../lib/doc-reports.mjs';
import {cfg} from '../lib/env.mjs';
test('report space uses the workbench shell at both widths', async({page},info)=>{
  const {owner,project}=await reportTeam();
  const [name,value]=owner.cookie.split(';')[0].split('=');
  await page.context().addCookies([{name,value,url:cfg.base}]);
  await page.goto(cfg.base+'/#/reports');
  await expect(page.getByRole('heading',{name:'业务报告',exact:true})).toBeVisible();
  const host=page.locator('#reportsHost');
  await expect(host.getByRole('link',{name:project.name})).toBeVisible();
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:844});
    await expect(page.locator('body')).toHaveClass(/no-sidebar/);
    await expect(page.locator('body')).toHaveClass(/view-has-heading/);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({path:info.outputPath('report-space-'+width+'.png')});
  }
  await host.getByRole('link',{name:project.name}).click();
  await expect(host.getByRole('heading',{name:project.name})).toBeVisible();
});
