// Active only within interaction range, so weapon hotkeys keep their normal
// meaning elsewhere. World-side routing uses the same selected vehicle as E.
export class SeatPicker {
  constructor() {
    this.host = document.getElementById('seat-picker');
  }
  update(system, p, enabled) {
    const preferred = system.preferredVehicle;
    const car =
      (enabled &&
        (preferred &&
        system.vehicles.includes(preferred) &&
        system.surfaceDistance(preferred, p.pos.x, p.pos.z) <= 4.5
          ? preferred
          : system.nearest(p.pos.x, p.pos.z, 4.5))) ||
      null;
    const seats = car?.interactionAnchors.seats.filter((s) => !s.reserved && !s.aisleOnly && s.id) || [];
    if (car === this.car && seats.length === this.seats.length && seats.every((s, i) => this.seats[i] === s))
      return;
    this.car = car;
    this.seats = seats;
    this.host.hidden = !this.seats.length;
    if (this.host.hidden) return;
    const title = document.createElement('strong'),
      choices = document.createElement('div'),
      hint = document.createElement('small');
    title.textContent = car.kind.toUpperCase() + '  /  CHOOSE SEAT';
    hint.textContent =
      car.kind === 'bus'
        ? 'E ENTER   ·   T EXPLORE ALL SEATS   ·   N CALL PASSENGER'
        : 'NUMBER OR SCROLL TO SELECT    ·    E TO ENTER';
    this.host.replaceChildren(title, choices, hint);
    this.items = this.seats.map((seat, i) => {
      const option = document.createElement('span');
      const key = document.createElement('b');
      key.textContent = i + 1;
      const label =
        car.kind === 'bike'
          ? 'Rider'
          : car.kind === 'bus' && seat.id === 'front-passenger'
            ? 'Left · Forward'
            : seat.id === 'driver'
              ? car.kind === 'heli'
                ? 'Pilot · Left'
                : 'Driver · Left'
              : seat.id === 'front-passenger'
                ? 'Front · Right'
                : seat.id.replace('third', 'Row 3').replace('middle', 'Row 2').replace('-', ' · ');
      option.append(key, label);
      choices.append(option);
      return option;
    });
    this.select(0, false);
  }
  select(index, explicit = true) {
    if (!this.seats?.[index]) return false;
    this.index = index;
    this.explicit = explicit;
    this.items.forEach((el, i) => el.classList.toggle('current', i === index));
    return true;
  }
  cycle(delta) {
    const n = this.seats.length;
    return this.select((this.index + Math.sign(delta) + n) % n);
  }
  get selected() {
    return this.seats?.[this.index]?.id;
  }
}
