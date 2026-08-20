import type { Metadata } from "next";
import { IBM_Plex_Mono, Space_Grotesk } from "next/font/google";
import FireSimulator from "@/components/firesim/FireSimulator";

const ui = Space_Grotesk({
    subsets: ["latin"],
    weight: ["400", "500", "600", "700"],
    variable: "--fs-ui",
});

const mono = IBM_Plex_Mono({
    subsets: ["latin"],
    weight: ["400", "500"],
    variable: "--fs-mono",
});

export const metadata: Metadata = {
    title: "FIREDECK — Fire Choreography Simulator",
    description:
        "Simulate fire performance choreography: two staff spinners and one fire hoop, with audience view, floor plan, and beat-locked move timing.",
};

export default function FireSimPage() {
    return (
        <main className={`${ui.variable} ${mono.variable}`}>
            <FireSimulator />
        </main>
    );
}
