/* Milestone probe: drive libuv's event loop under wasmtime.
 *
 * A repeating timer must actually fire over wall-clock time and the loop must
 * terminate once the timer is stopped (no more active handles). This exercises
 * uv_default_loop / uv_timer_init / uv_timer_start / uv_run / uv_timer_stop —
 * the heart of our wasm stub. */

#include <stdio.h>
#include <uv.h>

static int ticks = 0;
static uv_timer_t timer;

static void on_tick(uv_timer_t* handle) {
  ticks++;
  printf("tick %d\n", ticks);
  if (ticks >= 3)
    uv_timer_stop(handle);
}

int main(void) {
  uv_loop_t* loop = uv_default_loop();

  uv_timer_init(loop, &timer);
  uv_timer_start(&timer, on_tick, 5, 5);

  uv_run(loop, UV_RUN_DEFAULT);

  printf("loop done after %d ticks\n", ticks);
  return 0;
}
