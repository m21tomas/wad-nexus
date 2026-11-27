package com.wadnexus.user;

import java.util.Optional;

import org.springframework.stereotype.Service;

import jakarta.servlet.http.HttpServletRequest;

@Service
public class UserService {

	private final UserRepository userRepository;
	
	public UserService(UserRepository userRepository) {
        this.userRepository = userRepository;
    }

    // A registration method that will accept user data and an HTTP request to get the IP address
    public User registerNewUser(String username, String email, HttpServletRequest request) {
        
        // Checking whether such a nickname already exists in the database
        Optional<User> existingUser = userRepository.findByUsername(username);
        if (existingUser.isPresent()) {
            throw new RuntimeException("This username is already used!");
        }

        User newUser = new User();
        newUser.setUsername(username);
        newUser.setEmail(email);

        String clientIp = getClientIp(request);

        newUser.addIpAddress(clientIp);

        return userRepository.save(newUser);
    }

    // A universal tool for extracting public IP addresses
    private String getClientIp(HttpServletRequest request) {
        String ip = request.getHeader("CF-Connecting-IP"); // Cloudflare header
        
        if (ip == null || ip.isEmpty() || "unknown".equalsIgnoreCase(ip)) {
            ip = request.getHeader("X-Forwarded-For"); // Standard Proxy
        }
        
        if (ip == null || ip.isEmpty() || "unknown".equalsIgnoreCase(ip)) {
            ip = request.getRemoteAddr(); // Direct IP connection
        }
        
        if (ip != null && ip.contains(",")) {
            ip = ip.split(",")[0].trim(); // If multiple IPs are returned, taking first one
        }
        
        return ip;
    }
}
