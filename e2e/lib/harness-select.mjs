export async function choose(page, label, option) {
  const trigger = page.getByRole("button", {
    name: new RegExp("^" + label + "："),
  });
  await trigger.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await trigger.click();
  const row = page.getByRole("option", {
    name: option,
    exact: typeof option === "string",
  });
  await row.click();
}
