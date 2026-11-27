package com.wadnexus.chat;

import java.time.LocalDateTime;

public class ChatMessage {
	
	private String id; // Redis is using String ID with UUID format
    private String text;
    private LocalDateTime timestamp;
    
    // For security reasons, we record IPs (for guest moderation/banning)
    private String ipAddress; 

    // Instead of the @ManyToOne User relation we save just information:
    private Long userId;        // Will be NULL, if a guest writes!
    private String username;    // If it's a guest then this is, for example, "Guest_4512", if registered user - true username
    private boolean isRegistered;
    
    public ChatMessage() {
    	
    }
    
	public ChatMessage(String text, String ipAddress, Long userId, String username,
			boolean isRegistered) {
		this.text = text;
		this.timestamp = LocalDateTime.now();;
		this.ipAddress = ipAddress;
		this.userId = userId;
		this.username = username;
		this.isRegistered = isRegistered;
	}

	public String getId() {
		return id;
	}

	public void setId(String id) {
		this.id = id;
	}

	public String getText() {
		return text;
	}

	public void setText(String text) {
		this.text = text;
	}

	public LocalDateTime getTimestamp() {
		return timestamp;
	}

	public void setTimestamp(LocalDateTime timestamp) {
		this.timestamp = timestamp;
	}

	public String getIpAddress() {
		return ipAddress;
	}

	public void setIpAddress(String ipAddress) {
		this.ipAddress = ipAddress;
	}

	public Long getUserId() {
		return userId;
	}

	public void setUserId(Long userId) {
		this.userId = userId;
	}

	public String getUsername() {
		return username;
	}

	public void setUsername(String username) {
		this.username = username;
	}

	public boolean isRegistered() {
		return isRegistered;
	}

	public void setRegistered(boolean isRegistered) {
		this.isRegistered = isRegistered;
	}
    
}
