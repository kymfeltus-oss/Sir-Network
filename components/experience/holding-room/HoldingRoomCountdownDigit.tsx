"use client";
export default function HoldingRoomCountdownDigit({ value, unitClass }: { value: string; unitClass: string }) { return <div className={`holding-room-countdown__value font-headline ${unitClass}`}><span className="holding-room-countdown__value-inner">{value}</span></div>; }
