// 게임 시계. 사전 시뮬레이션에서는 시간을 직접 앞으로 돌리고, 실제 진행에서는 벽시계를 쓴다.
class Clock {
  private simTime: number | null = null;
  now(): number {
    return this.simTime ?? Date.now();
  }
  get simulating() {
    return this.simTime !== null;
  }
  startSim(at: number) {
    this.simTime = at;
  }
  advance(to: number) {
    this.simTime = to;
  }
  endSim() {
    this.simTime = null;
  }
}
export const clock = new Clock();
