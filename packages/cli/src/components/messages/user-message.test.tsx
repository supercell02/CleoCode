import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";

import { ThemeProvider } from "../../providers/theme";
import { UserMessage } from "./user-message";

test("@path attachments show as paths under the message, never their contents", async () => {
    const { renderOnce, captureCharFrame, renderer } = await testRender(
        <ThemeProvider>
            <UserMessage message="@src/screens/home.tsx list the imports" mode="PLAN" attachments={["src/screens/home.tsx"]} />
        </ThemeProvider>,
        { width: 70, height: 8 },
    );
    await renderOnce();
    const screen = captureCharFrame();
    renderer.destroy();
    expect(screen).toContain("@src/screens/home.tsx list the imports");
    expect(screen).toContain("↳ attached src/screens/home.tsx");
});
