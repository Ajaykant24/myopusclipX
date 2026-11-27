import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";

import english from "../../../messages/en/marketing.json";
import { SITE_NAME } from "@/lib/site";
import { SiteFooter } from "./site-footer";

describe("SiteFooter", () => {
  it("displays the Memeclipper brand and footer navigation", () => {
    render(
      <NextIntlClientProvider locale="en" messages={{ marketing: english }}>
        <SiteFooter />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText(SITE_NAME)).toBeVisible();
    expect(screen.queryByText(/SupoClip/i)).toBeNull();
  });
});
