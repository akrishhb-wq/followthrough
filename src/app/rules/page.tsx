import { money } from "@/lib/format";
import { POINTS, RULES } from "@/lib/rules";

export const metadata = { title: "Rules" };

export default function Rules() {
  return (
    <main className="narrow prose">
      <h1>The rules</h1>
      <h2>Rewards</h2>
      <p>You pay for a program: daily tasks, checks and a group. The reward for finishing is fixed before anyone joins and the creator pays it from their own share. Everyone who finishes gets the same reward. It never depends on how many people finish, on your rank or on luck.</p>
      <p>Cash back is never more than {money(RULES.maxCashBackCents)} per person and goes to the card you paid with. Paid challenges are for people aged 18 and over.</p>
      <h2>What counts as proof</h2>
      <p>Photos are taken with the camera in the app and must show that day&apos;s two code words, written by hand. Written proof needs at least {RULES.minNoteLength} characters in your own words. You have until midnight in the challenge&apos;s time zone, and three tries a day.</p>
      <h2>Who checks it</h2>
      <p>An automatic check approves clear proof. It can&apos;t reject anything. If it isn&apos;t sure, three other participants who don&apos;t know whose proof it is take a look, and two of them agreeing decides it. In small groups, or if proof looks reused, the creator decides.</p>
      <p>If nobody decides within {RULES.reviewWindowHours} hours of the last day, your proof counts, unless it was flagged as reused. Flagged proof always waits for a person.</p>
      <h2>Days off</h2>
      <p>You can miss {RULES.gracePerWeek} day in each block of seven, counted from day 1. A second miss in the same block means you can&apos;t earn the finisher reward, but you can keep going for points.</p>
      <h2>Appeals</h2>
      <p>If your proof is rejected, you can appeal within {RULES.appealWindowHours} hours. Someone from our team decides, never the creator. That decision is final and we keep a record of it. Your reward waits until your appeal is decided.</p>
      <h2>Checks before payout</h2>
      <p>We check about {RULES.auditRate * 100} in every 100 cash back finishers by hand, picked at random. We also check when one card has paid for more than one person.</p>
      <h2>Refunds</h2>
      <p>Leave before day 1 for a full refund. After that, ask for a refund from your challenge page and a person will look at it. If a creator cancels, everyone gets all their money back. Nothing here limits your rights under Australian Consumer Law, including a refund when a service has a major problem.</p>
      <h2>Points</h2>
      <p>A day is worth {POINTS.day} points, seven days in a row add {POINTS.weekStreak}, finishing adds {POINTS.finish} and reviewing someone&apos;s proof adds {POINTS.review}. Points unlock perks. They can&apos;t be bought, sold or turned into cash.</p>
      <h2>For creators</h2>
      <p>You can&apos;t run challenges about weight loss, fasting, dieting or extreme exercise. You can&apos;t promise health, weight or income results, in the app or when you promote it. Pots, prize draws and bets aren&apos;t allowed. Tell your followers you&apos;re paid for sales.</p>
    </main>
  );
}
