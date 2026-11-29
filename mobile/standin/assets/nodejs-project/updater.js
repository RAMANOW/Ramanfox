// The stand-in core's updater (NATIVE-UI.md): nothing's fetched. The stand-in's states say what an update looks like.
export class Updater {
  start() {}
  state() {
    return null;
  }
  async update() {
    return true;
  }
  install() {}
}
