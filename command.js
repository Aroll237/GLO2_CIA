var Command = {
  name: "Command Module",
  status: "OK",
  
  check: function(){
    console.log("Command Ready !")
    return true
  }
}

module.exports = Command